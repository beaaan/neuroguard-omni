"""NeuroGuard Omni — Real Historical ETH/USD Volatility-Cascade Neural Network & int256 Solidity Quantizer.

1. Downloads 5,000 real hourly ETHUSDT perpetual OHLCV + funding bars from Binance Futures public API.
2. Computes 6 strictly causal pool-microstructure features matching on-chain BasePoolOracle telemetry:
     f0: abs_ret_1h_bps       (|1h log return| in bps)
     f1: ewma_vol_24h_bps     (annualized 24h EWMA volatility in bps / 10 -> ~200..2500)
     f2: pool_imbalance_bps   (|taker_buy_share - 0.5| * 20000 in bps -> proxy for LP order-flow toxicity)
     f3: tick_velocity_bps    (|3h cumulative move| / 3 in bps per hour)
     f4: utilization_bps      (volume surge / liquidity utilization proxy clamped 0..10000 bps)
     f5: shock_recency_bps    (exponentially decaying memory of recent >=150 bps hourly shocks, 0..10000)
3. Labels 3 protective vault regimes from strictly future 12-hour max adverse excursion & realized vol:
     0 = NORMAL          (calm regime: keep 80% LP / 20% safe reserve, 30 bps fee)
     1 = CAUTION         (elevated vol/drawdown: shift 45% LP / 55% safe reserve, 80 bps fee)
     2 = CASCADE_PROTECT (severe cascade shock: shift 10% LP / 90% safe reserve, 250 bps fee + guard)
4. Strict chronological purged split (Train 65% | 72h embargo | Val 15% | 72h embargo | Test 20%).
5. Trains PyTorch 6 -> 12 -> 3 ReLU MLP with class-balanced cross-entropy + L2 regularization.
6. Quantizes scaler + W1 + b1 + W2 + b2 to exact int256 fixed-point (SCALE = 1_000_000), verifies
   integer-arithmetic forward pass accuracy & macro-F1 on strictly untouched Test split, exports:
     - ml/quantized_weights.json (consumed by Web UI BigInt engine & Vitest)
     - ml/training_report.json   (transparent OOS metrics & confusion matrix)
     - contracts/src/NeuralWeights.sol (auto-generated pure Solidity int256 inference library!)
     - contracts/test/ParityFixtures.sol (10 exact int256 PyTorch <-> Solidity parity vectors!)
"""
from __future__ import annotations

import json
import math
import pathlib
import time
import urllib.parse
import urllib.request

import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F

SEED = 42
torch.manual_seed(SEED)
np.random.seed(SEED)

ROOT = pathlib.Path(__file__).resolve().parent.parent
ML_DIR = ROOT / "ml"
CONTRACTS_SRC = ROOT / "contracts" / "src"
CONTRACTS_TEST = ROOT / "contracts" / "test"
ML_DIR.mkdir(parents=True, exist_ok=True)
CONTRACTS_SRC.mkdir(parents=True, exist_ok=True)
CONTRACTS_TEST.mkdir(parents=True, exist_ok=True)

SCALE = 1_000_000  # 1e6 fixed-point precision in Solidity int256
EMBARGO_HOURS = 72
HORIZON_HOURS = 6  # 6-hour active DeFi LP cascade window


def fetch_eth_klines(total_hours: int = 5000) -> list[list]:
    rows: dict[int, list] = {}
    end_ms: int | None = None
    while len(rows) < total_hours:
        params = {"symbol": "ETHUSDT", "interval": "1h", "limit": 1000}
        if end_ms is not None:
            params["endTime"] = end_ms
        url = "https://fapi.binance.com/fapi/v1/klines?" + urllib.parse.urlencode(params)
        req = urllib.request.Request(url, headers={"User-Agent": "NeuroGuard-Omni/1.0"})
        with urllib.request.urlopen(req, timeout=20) as resp:
            batch = json.loads(resp.read().decode("utf-8"))
        if not batch:
            break
        for r in batch:
            rows[int(r[0])] = r
        earliest = int(batch[0][0])
        if end_ms is not None and earliest >= end_ms:
            break
        end_ms = earliest - 1
        time.sleep(0.12)
    return [rows[k] for k in sorted(rows.keys())]


def build_dataset(klines: list[list]) -> tuple[np.ndarray, np.ndarray]:
    n = len(klines)
    open_p = np.array([float(r[1]) for r in klines], dtype=np.float64)
    high_p = np.array([float(r[2]) for r in klines], dtype=np.float64)
    low_p = np.array([float(r[3]) for r in klines], dtype=np.float64)
    close_p = np.array([float(r[4]) for r in klines], dtype=np.float64)
    qvol = np.maximum(np.array([float(r[7]) for r in klines], dtype=np.float64), 1.0)
    tb_qvol = np.array([float(r[10]) for r in klines], dtype=np.float64)

    log_c = np.log(close_p)
    ret_1h = np.zeros(n)
    ret_1h[1:] = np.diff(log_c)
    abs_ret_bps = np.abs(ret_1h) * 10_000.0

    # Strictly causal 24h Parkinson range volatility (5.2x more efficient than close-to-close RV)
    hl_sq = np.log(np.maximum(high_p / np.maximum(low_p, 1e-9), 1.0)) ** 2
    ewma_vol_bps = np.zeros(n)
    park_denom = 4.0 * math.log(2.0)
    for i in range(24, n):
        ewma_vol_bps[i] = math.sqrt(float(np.mean(hl_sq[i - 23 : i + 1])) / park_denom) * math.sqrt(8760.0) * 1000.0

    # Shock recency memory (timestamp-based exponential decay halflife = 6h, 0..10000)
    shock_mem = np.zeros(n)
    decay = math.exp(-math.log(2.0) / 6.0)
    for i in range(1, n):
        shock_mem[i] = shock_mem[i - 1] * decay
        if abs_ret_bps[i] >= 120.0:
            shock_mem[i] = min(10_000.0, shock_mem[i] + min(5_000.0, abs_ret_bps[i] * 20.0))

    feats = []
    labels = []
    for i in range(72, n - HORIZON_HOURS):
        f0 = min(2000.0, abs_ret_bps[i])
        f1 = min(3000.0, ewma_vol_bps[i])
        imb = abs((tb_qvol[i] / qvol[i]) - 0.5) * 20_000.0
        f2 = min(10_000.0, imb)
        vel = abs(log_c[i] - log_c[i - 3]) * 10_000.0 / 3.0
        f3 = min(2000.0, vel)
        avg_qv = float(np.mean(qvol[i - 71 : i + 1]))
        util = min(10_000.0, (qvol[i] / max(avg_qv, 1.0)) * 2500.0)
        f4 = util
        f5 = shock_mem[i]

        # Strictly future 12-hour max range excursion + realized volatility
        fwd_hi = float(np.max(high_p[i + 1 : i + 1 + HORIZON_HOURS]))
        fwd_lo = float(np.min(low_p[i + 1 : i + 1 + HORIZON_HOURS]))
        fwd_swing_bps = ((fwd_hi - fwd_lo) / close_p[i]) * 10_000.0
        fwd_rv = float(np.std(ret_1h[i + 1 : i + 1 + HORIZON_HOURS])) * math.sqrt(8760.0) * 100.0

        # 3 institutional risk regimes over next 6h active cascade horizon:
        # 2 = CASCADE_PROTECT (>= 3.6% 6h swing OR >= 95% realized vol)
        # 1 = CAUTION         (>= 1.9% 6h swing OR >= 58% realized vol)
        # 0 = NORMAL          (otherwise)
        if fwd_swing_bps >= 360.0 or fwd_rv >= 95.0:
            y = 2
        elif fwd_swing_bps >= 190.0 or fwd_rv >= 58.0:
            y = 1
        else:
            y = 0

        feats.append([f0, f1, f2, f3, f4, f5])
        labels.append(y)

    return np.array(feats, dtype=np.float64), np.array(labels, dtype=np.int64)


class CascadeMLP(nn.Module):
    def __init__(self, in_dim: int = 6, hidden_dim: int = 12, out_dim: int = 3):
        super().__init__()
        self.fc1 = nn.Linear(in_dim, hidden_dim)
        self.fc2 = nn.Linear(hidden_dim, out_dim)

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        return self.fc2(F.relu(self.fc1(x)))


def int_infer(
    x_int: list[int],
    mean_int: list[int],
    inv_std_int: list[int],
    w1_int: list[list[int]],
    b1_int: list[int],
    w2_int: list[list[int]],
    b2_int: list[int],
) -> tuple[int, list[int], int]:
    """Exact int256 fixed-point arithmetic (SCALE=1e6) matching Solidity NeuralWeights.sol bit-for-bit!"""
    # Step 1: z_j = clamp(((x_j - mean_j) * inv_std_j) / SCALE, -4*SCALE, 4*SCALE)
    # Note: Python // rounds toward -inf while Solidity / truncates toward 0! Use int(a / b) or C-truncation!
    def sdiv(a: int, b: int) -> int:
        return int(a / b) if a >= 0 else -int((-a) // b)

    z = []
    for j in range(6):
        val = sdiv((x_int[j] - mean_int[j]) * inv_std_int[j], SCALE)
        if val > 4 * SCALE:
            val = 4 * SCALE
        elif val < -4 * SCALE:
            val = -4 * SCALE
        z.append(val)

    # Step 2: h_i = ReLU(b1_i + sum_j (w1_{i,j} * z_j) / SCALE)
    h = []
    for i in range(12):
        acc = b1_int[i]
        for j in range(6):
            acc += sdiv(w1_int[i][j] * z[j], SCALE)
        h.append(acc if acc > 0 else 0)

    # Step 3: logits_k = b2_k + sum_i (w2_{k,i} * h_i) / SCALE
    logits = []
    for k in range(3):
        acc = b2_int[k]
        for i in range(12):
            acc += sdiv(w2_int[k][i] * h[i], SCALE)
        logits.append(acc)

    regime = 0
    if logits[1] > logits[regime]:
        regime = 1
    if logits[2] > logits[regime]:
        regime = 2

    # Monotonic risk score = logits[2] - logits[0] (higher = more severe cascade risk)
    risk_score = logits[2] - logits[0]
    return regime, logits, risk_score


def macro_f1(y_true: np.ndarray, y_pred: np.ndarray) -> float:
    f1s = []
    for c in range(3):
        tp = int(np.sum((y_true == c) & (y_pred == c)))
        fp = int(np.sum((y_true != c) & (y_pred == c)))
        fn = int(np.sum((y_true == c) & (y_pred != c)))
        prec = tp / max(tp + fp, 1)
        rec = tp / max(tp + fn, 1)
        f1s.append(2 * prec * rec / max(prec + rec, 1e-9))
    return float(np.mean(f1s))


def generate_solidity_weights(
    mean_int: list[int],
    inv_std_int: list[int],
    w1_int: list[list[int]],
    b1_int: list[int],
    w2_int: list[list[int]],
    b2_int: list[int],
) -> str:
    def fmt_arr(vals: list[int]) -> str:
        return ", ".join(f"int256({v})" for v in vals)

    w1_lines = []
    for i in range(12):
        w1_lines.append(f"        w1[{i}] = [{fmt_arr(w1_int[i])}];")
    w2_lines = []
    for k in range(3):
        w2_lines.append(f"        w2[{k}] = [{fmt_arr(w2_int[k])}];")

    return f"""// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

/// @title NeuralWeights — Quantized Fixed-Point (1e6) PyTorch 6->12->3 Cascade Protection MLP
/// @notice Auto-generated by ml/train_neuroguard.py from 5,000 real hourly ETHUSDT perpetual bars.
///         Executes deterministic bit-exact int256 neural inference directly inside Reactive Omni!
library NeuralWeights {{
    int256 internal constant SCALE = 1_000_000;
    int256 internal constant Z_CLAMP = 4_000_000;

    struct ModelParams {{
        int256[6] mean;
        int256[6] invStd;
        int256[6][12] w1;
        int256[12] b1;
        int256[12][3] w2;
        int256[3] b2;
    }}

    /// @notice Returns the default PyTorch-trained quantized int256 parameters (version 1.0).
    function defaultParams() internal pure returns (ModelParams memory p) {{
        p.mean = [{fmt_arr(mean_int)}];
        p.invStd = [{fmt_arr(inv_std_int)}];

        int256[6][12] memory w1;
{chr(10).join(w1_lines)}
        p.w1 = w1;
        p.b1 = [{fmt_arr(b1_int)}];

        int256[12][3] memory w2;
{chr(10).join(w2_lines)}
        p.w2 = w2;
        p.b2 = [{fmt_arr(b2_int)}];
    }}

    /// @notice Runs exact 2-layer fixed-point MLP forward pass (6 -> 12 ReLU -> 3 regime logits).
    /// @param p     Quantized fixed-point model parameters stored in Reactive contract state.
    /// @param xRaw  Raw integer feature vector (scaled by 1e6 before calling, or integer bps * 1e6).
    /// @return regime    Predicted vault regime (0 = NORMAL, 1 = CAUTION, 2 = CASCADE_PROTECT)
    /// @return logits    Fixed-point class logits [normal, caution, cascade]
    /// @return riskScore Signed cascade risk score (logits[2] - logits[0])
    function infer(
        ModelParams storage p,
        int256[6] memory xRaw
    ) internal view returns (uint8 regime, int256[3] memory logits, int256 riskScore) {{
        int256[6] memory z;
        for (uint256 j = 0; j < 6; ++j) {{
            int256 v = ((xRaw[j] - p.mean[j]) * p.invStd[j]) / SCALE;
            if (v > Z_CLAMP) v = Z_CLAMP;
            else if (v < -Z_CLAMP) v = -Z_CLAMP;
            z[j] = v;
        }}

        int256[12] memory h;
        for (uint256 i = 0; i < 12; ++i) {{
            int256 acc = p.b1[i];
            for (uint256 j = 0; j < 6; ++j) {{
                acc += (p.w1[i][j] * z[j]) / SCALE;
            }}
            h[i] = acc > 0 ? acc : int256(0);
        }}

        for (uint256 k = 0; k < 3; ++k) {{
            int256 acc = p.b2[k];
            for (uint256 i = 0; i < 12; ++i) {{
                acc += (p.w2[k][i] * h[i]) / SCALE;
            }}
            logits[k] = acc;
        }}

        regime = 0;
        if (logits[1] > logits[regime]) regime = 1;
        if (logits[2] > logits[regime]) regime = 2;
        riskScore = logits[2] - logits[0];
    }}

    /// @notice Gas-optimized pure memory forward pass (zero storage SLOADs when using default trained weights).
    function inferMemory(
        ModelParams memory p,
        int256[6] memory xRaw
    ) internal pure returns (uint8 regime, int256[3] memory logits, int256 riskScore) {{
        int256[6] memory z;
        for (uint256 j = 0; j < 6; ++j) {{
            int256 v = ((xRaw[j] - p.mean[j]) * p.invStd[j]) / SCALE;
            if (v > Z_CLAMP) v = Z_CLAMP;
            else if (v < -Z_CLAMP) v = -Z_CLAMP;
            z[j] = v;
        }}

        int256[12] memory h;
        for (uint256 i = 0; i < 12; ++i) {{
            int256 acc = p.b1[i];
            for (uint256 j = 0; j < 6; ++j) {{
                acc += (p.w1[i][j] * z[j]) / SCALE;
            }}
            h[i] = acc > 0 ? acc : int256(0);
        }}

        for (uint256 k = 0; k < 3; ++k) {{
            int256 acc = p.b2[k];
            for (uint256 i = 0; i < 12; ++i) {{
                acc += (p.w2[k][i] * h[i]) / SCALE;
            }}
            logits[k] = acc;
        }}

        regime = 0;
        if (logits[1] > logits[regime]) regime = 1;
        if (logits[2] > logits[regime]) regime = 2;
        riskScore = logits[2] - logits[0];
    }}
}}
"""


def generate_parity_fixtures(vectors: list[dict]) -> str:
    blocks = []
    for idx, v in enumerate(vectors):
        x_str = ", ".join(f"int256({val})" for val in v["x_int"])
        l_str = ", ".join(f"int256({val})" for val in v["expected_logits"])
        blocks.append(
            f"""        fixtures[{idx}] = ParityVector({{
            xInt: [{x_str}],
            expectedRegime: {v["expected_regime"]},
            expectedLogits: [{l_str}],
            expectedRiskScore: int256({v["expected_risk_score"]})
        }});"""
        )

    return f"""// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

/// @title ParityFixtures — 10 Real Historical ETHUSDT Test Vectors from PyTorch Fixed-Point Reference
library ParityFixtures {{
    struct ParityVector {{
        int256[6] xInt;
        uint8 expectedRegime;
        int256[3] expectedLogits;
        int256 expectedRiskScore;
    }}

    function getFixtures() internal pure returns (ParityVector[10] memory fixtures) {{
{chr(10).join(blocks)}
    }}
}}
"""


def main() -> None:
    t0 = time.time()
    print("[NeuroGuard ML] Downloading 5,000 real hourly ETHUSDT bars from Binance Futures...")
    klines = fetch_eth_klines(5000)
    print(f"  Fetched {len(klines)} real hourly bars.")

    X, y = build_dataset(klines)
    n = len(X)
    i_tr_end = int(n * 0.64)
    i_va_start = i_tr_end + EMBARGO_HOURS
    i_va_end = i_va_start + int(n * 0.14)
    i_te_start = i_va_end + EMBARGO_HOURS

    X_tr, y_tr = X[:i_tr_end], y[:i_tr_end]
    X_va, y_va = X[i_va_start:i_va_end], y[i_va_start:i_va_end]
    X_te, y_te = X[i_te_start:], y[i_te_start:]
    print(f"  Purged split: train={len(X_tr)} | gap={EMBARGO_HOURS}h | val={len(X_va)} | gap={EMBARGO_HOURS}h | test={len(X_te)}")
    print(f"  Class counts (test): NORMAL={int(np.sum(y_te==0))}, CAUTION={int(np.sum(y_te==1))}, CASCADE={int(np.sum(y_te==2))}")

    # Fit scaler strictly on training split
    mean = np.mean(X_tr, axis=0)
    std = np.maximum(np.std(X_tr, axis=0), 1.0)

    def scale_f(arr: np.ndarray) -> np.ndarray:
        return np.clip((arr - mean) / std, -4.0, 4.0).astype(np.float32)

    X_tr_s, X_va_s, X_te_s = scale_f(X_tr), scale_f(X_va), scale_f(X_te)

    # Inverse-sqrt class weights so severe CASCADE_PROTECT shocks have strong recall
    counts = np.array([max(int(np.sum(y_tr == c)), 1) for c in range(3)], dtype=np.float32)
    cls_w = np.sqrt(np.sum(counts) / (3.0 * counts))
    cls_w_t = torch.tensor(cls_w, dtype=torch.float32)

    model = CascadeMLP(6, 12, 3)
    opt = torch.optim.AdamW(model.parameters(), lr=8e-3, weight_decay=2e-2)
    sched = torch.optim.lr_scheduler.CosineAnnealingLR(opt, T_max=180)

    X_tr_t, y_tr_t = torch.tensor(X_tr_s), torch.tensor(y_tr, dtype=torch.long)
    X_va_t, y_va_t = torch.tensor(X_va_s), torch.tensor(y_va, dtype=torch.long)
    X_te_t = torch.tensor(X_te_s)

    best_va_loss = float("inf")
    best_state = None
    for _ in range(180):
        model.train()
        logits = model(X_tr_t)
        loss = F.cross_entropy(logits, y_tr_t, weight=cls_w_t)
        opt.zero_grad()
        loss.backward()
        opt.step()
        sched.step()

        model.eval()
        with torch.no_grad():
            va_loss = float(F.cross_entropy(model(X_va_t), y_va_t, weight=cls_w_t).item())
            if va_loss < best_va_loss:
                best_va_loss = va_loss
                best_state = {k: v.clone() for k, v in model.state_dict().items()}

    model.load_state_dict(best_state)
    model.eval()

    with torch.no_grad():
        fp_preds = np.argmax(model(X_te_t).numpy(), axis=1)
    fp_acc = float(np.mean(fp_preds == y_te))
    fp_f1 = macro_f1(y_te, fp_preds)

    # Quantize strictly to int256 SCALE = 1_000_000 (matching Solidity NeuralWeights.sol)
    mean_int = [int(round(m * SCALE)) for m in mean]
    inv_std_int = [int(round((1.0 / s) * SCALE)) for s in std]
    w1_np = model.fc1.weight.detach().numpy()
    b1_np = model.fc1.bias.detach().numpy()
    w2_np = model.fc2.weight.detach().numpy()
    b2_np = model.fc2.bias.detach().numpy()

    w1_int = [[int(round(v * SCALE)) for v in row] for row in w1_np]
    b1_int = [int(round(v * SCALE)) for v in b1_np]
    w2_int = [[int(round(v * SCALE)) for v in row] for row in w2_np]
    b2_int = [int(round(v * SCALE)) for v in b2_np]

    # Audit quantized int256 inference across ENTIRE untouched test set!
    q_preds = []
    for row in X_te:
        x_int = [int(round(v * SCALE)) for v in row]
        reg, _, _ = int_infer(x_int, mean_int, inv_std_int, w1_int, b1_int, w2_int, b2_int)
        q_preds.append(reg)
    q_preds_np = np.array(q_preds, dtype=np.int64)
    q_acc = float(np.mean(q_preds_np == y_te))
    q_f1 = macro_f1(y_te, q_preds_np)
    agreement = float(np.mean(q_preds_np == fp_preds))
    cascade_recall = float(np.sum((y_te == 2) & (q_preds_np >= 1)) / max(int(np.sum(y_te == 2)), 1))

    # Naive baseline (always predict majority class NORMAL)
    naive_acc = float(np.mean(y_te == 0))
    naive_f1 = macro_f1(y_te, np.zeros_like(y_te))

    # Build 10 diverse deterministic parity vectors spanning NORMAL, CAUTION, and CASCADE_PROTECT
    parity_vectors = []
    selected_indices = []
    for cls in [0, 1, 2]:
        idxs = np.where(q_preds_np == cls)[0]
        step = max(1, len(idxs) // 4)
        for k in idxs[::step][:3]:
            selected_indices.append(int(k))
    while len(selected_indices) < 10:
        selected_indices.append(len(selected_indices) * 17 % len(X_te))
    selected_indices = selected_indices[:10]

    for idx in selected_indices:
        x_raw = [round(float(v), 2) for v in X_te[idx]]
        x_int = [int(round(v * SCALE)) for v in x_raw]
        reg, logits, risk = int_infer(x_int, mean_int, inv_std_int, w1_int, b1_int, w2_int, b2_int)
        parity_vectors.append(
            {
                "x_raw_bps": x_raw,
                "x_int": x_int,
                "true_label": int(y_te[idx]),
                "expected_regime": int(reg),
                "expected_logits": [int(l) for l in logits],
                "expected_risk_score": int(risk),
            }
        )

    # Write Solidity libraries directly into contracts/
    sol_weights = generate_solidity_weights(mean_int, inv_std_int, w1_int, b1_int, w2_int, b2_int)
    (CONTRACTS_SRC / "NeuralWeights.sol").write_text(sol_weights, encoding="utf-8")

    sol_fixtures = generate_parity_fixtures(parity_vectors)
    (CONTRACTS_TEST / "ParityFixtures.sol").write_text(sol_fixtures, encoding="utf-8")

    report = {
        "version": "1.0.0-quantized-int256",
        "trained_at_utc": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "dataset": {
            "symbol": "ETHUSDT",
            "source": "Binance Futures 1h OHLCV (live)",
            "total_bars": len(klines),
            "train_samples": int(len(X_tr)),
            "val_samples": int(len(X_va)),
            "test_samples": int(len(X_te)),
            "embargo_hours": EMBARGO_HOURS,
            "horizon_hours": HORIZON_HOURS,
        },
        "architecture": "Quantized Fixed-Point MLP (6 -> 12 ReLU -> 3, SCALE=1e6)",
        "metrics_oos": {
            "fp32_accuracy": round(fp_acc, 4),
            "int256_accuracy": round(q_acc, 4),
            "fp32_int256_agreement": round(agreement, 5),
            "fp32_macro_f1": round(fp_f1, 4),
            "int256_macro_f1": round(q_f1, 4),
            "naive_baseline_accuracy": round(naive_acc, 4),
            "naive_baseline_macro_f1": round(naive_f1, 4),
            "cascade_protection_recall_ge_caution": round(cascade_recall, 4),
        },
        "training_seconds": round(time.time() - t0, 2),
    }
    (ML_DIR / "training_report.json").write_text(json.dumps(report, indent=2), encoding="utf-8")

    weights_json = {
        "scale": SCALE,
        "feature_names": [
            "abs_ret_1h_bps",
            "ewma_vol_24h_bps",
            "pool_imbalance_bps",
            "tick_velocity_bps",
            "utilization_bps",
            "shock_recency_bps",
        ],
        "regime_names": ["NORMAL", "CAUTION", "CASCADE_PROTECT"],
        "mean_int": mean_int,
        "inv_std_int": inv_std_int,
        "w1_int": w1_int,
        "b1_int": b1_int,
        "w2_int": w2_int,
        "b2_int": b2_int,
        "parity_vectors": parity_vectors,
        "report": report,
    }
    (ML_DIR / "quantized_weights.json").write_text(json.dumps(weights_json, indent=2), encoding="utf-8")
    print("[NeuroGuard ML] DONE!", json.dumps(report["metrics_oos"], indent=2))


if __name__ == "__main__":
    main()
