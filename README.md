# NeuroGuard Omni

**Autonomous On-Chain Fixed-Point Neural Risk Sentinel on Reactive Omni**

NeuroGuard Omni executes a real PyTorch-trained quantized fixed-point neural network (`6 -> 12 ReLU -> 3`, `int256`, `SCALE = 1e6`) **directly inside a Reactive Omni smart contract** (`NeuroGuardReactive.sol` on Reactive Lasna `5318007`) to protect a Base Sepolia DeFi liquidity vault (`SentinelVault.sol` on Base Sepolia `84532`) against sub-2-second volatility and liquidation cascades — with **zero off-chain keepers, zero relayers, and zero floating-point drift**.

---

## Why Reactive Omni?

Built natively against the official [`Reactive-Network/reactive-lib-omni`](https://github.com/Reactive-Network/reactive-lib-omni) (`solc 0.8.29`):

1. **Native Reactive Omni Architecture (No Legacy Dual-Network RVM):**
   - Inherits `AbstractReactive` connected directly to the Reactive Omni `SYSTEM` contract (`0x8888888888888888888888888888888888888888`) on Reactive Lasna (`5318007`, ~1s CometBFT finality).
   - Dispatches cross-chain protective actions via `SYSTEM.requestCallbackV_1_0(...)` (replacing the deprecated `emit Callback(...)` pattern).
   - Destination `SentinelVault` inherits `AbstractCallback` and enforces both `onlyServiceProvider` (Base Sepolia Callback Proxy `0x476F44b11F5C942c58f4c8E3d0300E5710743585`) and `onlyCallbackSender` (injected authenticated `NeuroGuardReactive` address).
2. **Base Sepolia 200ms Timestamp Discipline:**
   - Base Sepolia produces blocks every `200ms`. Both `BasePoolOracle.sol` (EWMA volatility, tick velocity, shock recency decay), `NeuroGuardReactive.sol` (anti-spam de-escalation cooldown), and `SentinelVault.sol` (120s toxic-flow swap guard + `loopLatencySecs = block.timestamp - originTimestamp`) use **strict `block.timestamp` wall-clock timing** — zero `block.number` timers.
3. **Real Quantized PyTorch Model with 0-ULP Bit-Exact Parity:**
   - Trained (`ml/train_neuroguard.py`) on **5,000 real hourly ETHUSDT Binance Futures OHLCV bars** with strictly chronological splits and **72-hour embargo gaps** (`3,150 train / 689 val / 939 OOS test`, `6h` forward cascade horizon).
   - Out-of-sample test metrics (honest, untouched):
     - **Macro-F1 (`int256`):** `0.4396` vs `0.2094` naive baseline (**2.10x lift**)
     - **Cascade Early-Warning Recall (`>= CAUTION`):** `68.7%`
     - **Accuracy (`int256`):** `48.99%` vs `45.79%` majority baseline
     - **FP32 ↔ `int256` Quantization Agreement:** **`100.0%`** across all 939 OOS bars
   - Verified **10/10 exact (0-ULP)** parity across PyTorch (`ml/quantized_weights.json`), Solidity EVM (`contracts/test/NeuroGuardOmni.t.sol`), and browser/API BigInt (`tests/neuralEngine.test.ts`).

---

## System Architecture

```text
Base Sepolia (84532 · 200ms blocks)
  └─ BasePoolOracle.sol ── emits MarketTelemetry(6 causal features, block.timestamp)
          │
          ▼  (Reactive Omni Subscription via SYSTEM 0x8888...8888)
Reactive Lasna Omni (5318007 · ~1s CometBFT finality)
  └─ NeuroGuardReactive.sol
       ├─ NeuralWeights.inferMemory()  // 6 -> 12 ReLU -> 3 fixed-point int256 MLP
       ├─ Escalations bypass cooldown for immediate sub-2s protection
       └─ SYSTEM.requestCallbackV_1_0(Base Sepolia, SentinelVault, payload)
          │
          ▼  (Base Sepolia Callback Proxy 0x476F44b11F5C942c58f4c8E3d0300E5710743585)
Base Sepolia (84532)
  └─ SentinelVault.sol::applyNeuralProtection(...)
       ├─ NORMAL          -> 80% LP / 20% Safe Reserve ·  30 bps fee · Normal routing
       ├─ CAUTION         -> 45% LP / 55% Safe Reserve ·  80 bps fee · De-risking
       └─ CASCADE_PROTECT -> 10% LP / 90% Safe Reserve · 250 bps fee · 120s Toxic-Flow Guard
```

---

## Repository Layout

| Path | Description |
|---|---|
| `ml/train_neuroguard.py` | Downloads 5,000 real hourly ETHUSDT bars, trains `6->12->3` PyTorch MLP with 72h purged chronological split, quantizes to `int256` (`SCALE=1e6`), and exports Solidity & JSON artifacts |
| `contracts/src/NeuralWeights.sol` | Auto-generated fixed-point `int256` neural weights + gas-optimized `inferMemory()` & `infer()` |
| `contracts/src/BasePoolOracle.sol` | Origin chain telemetry oracle on Base Sepolia (200ms timestamp-safe EWMA & shock decay) |
| `contracts/src/NeuroGuardReactive.sol` | Reactive Omni contract (`AbstractReactive`, `SYSTEM.subscribe`, on-chain neural `react()`, `requestCallbackV_1_0`, owner hot-reload `updateModelParams`) |
| `contracts/src/SentinelVault.sol` | Destination LP vault (`AbstractCallback`, atomic LP/Safe Reserve rebalance, dynamic fee, timestamp toxic-flow swap guard, latency tracker) |
| `contracts/test/NeuroGuardOmni.t.sol` | Foundry test suite verifying Omni subscription, 10-vector 0-ULP PyTorch↔Solidity parity, end-to-end shock→callback→rebalance loop, security guards, and timestamp cooldowns |
| `contracts/script/DeployNeuroGuard.s.sol` | 5-step Foundry deployment & live shock-loop broadcast scripts |
| `scripts/deploy-live.sh` | Turnkey 1-command live testnet deployment & lREACT bridge script |
| `server/index.ts` | Express API reading live Base Sepolia + Reactive Lasna RPC blocks/bytecode (`viem`) and live Binance ETHUSDT telemetry |
| `src/` | React 19 + Tailwind v4 + Recharts institutional console (`Neural Sentinel`, `Reactive Omni Loop`, `Model & Parity Audit`) |

---

## Quick Start

### 1. Run Smart Contract Tests (Foundry)
```bash
cd contracts
forge test -vv --gas-report
```
Verified Foundry benchmark (`solc 0.8.29`, 7/7 tests passing in 37ms):
- `NeuroGuardReactive.previewInference` (full `6 -> 12 ReLU -> 3` on-chain neural forward pass): **`80,801` median gas**
- `SentinelVault.applyNeuralProtection` (atomic LP/Safe Reserve rebalance + dynamic fee + timestamp guard): **`25,370` avg gas**
- `BasePoolOracle.recordSwapTelemetry` (200ms timestamp-safe EWMA + shock decay): **`84,105` gas**
- `test_BitExactPyTorchSolidityParity`: **10/10 real ETHUSDT vectors matched at 0 ULP**

### 2. Re-Train & Re-Quantize the Neural Network (Optional)
```bash
uv run --with torch --with numpy python ml/train_neuroguard.py
```

### 3. Run the Live Console & Parity Tests
```bash
npm install
npm test             # Vitest: 10/10 0-ULP PyTorch <-> BigInt parity & policy tests
npm run build        # Production Vite bundle
npm run server       # Starts live API + built UI on http://127.0.0.1:8795
```

### 4. Deploy Live to Base Sepolia + Reactive Lasna Omni
Copy `.env.example` to `.env`, set `DEPLOYER_PRIVATE_KEY` for a wallet holding `>= 0.08` Base Sepolia ETH, and run:
```bash
bash scripts/deploy-live.sh
```
The script automatically bridges `0.05` Base Sepolia ETH → `5 lREACT` via Reactive's official faucet contract (`0x2afaFD298b23b62760711756088F75B7409f5967`), deploys all three contracts, binds the vault, triggers a real end-to-end shock callback, and writes verified addresses & tx hashes to `LIVE_DEPLOYMENTS.json`.

---

## Official Reactive Omni Network Constants Used

- **Reactive Lasna Testnet:** Chain ID `5318007` · RPC `https://lasna-rpc.rnk.dev/` · `SYSTEM` `0x8888888888888888888888888888888888888888` · Explorer `https://lasna.reactscan.net/`
- **Base Sepolia:** Chain ID `84532` · RPC `https://sepolia.base.org` · `CallbackProxy` `0x476F44b11F5C942c58f4c8E3d0300E5710743585` · `lREACT Faucet` `0x2afaFD298b23b62760711756088F75B7409f5967`
- **Optional Destination (Unichain Sepolia):** Chain ID `1301` · `CallbackProxy` `0x775c9B990ADe401060B78D0e98684eEf8d2466C1`

## License

MIT
