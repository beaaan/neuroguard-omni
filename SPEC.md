# NeuroGuard Omni — Specification & Reactive Omni Buildathon Audit

**Project:** NeuroGuard Omni — On-Chain Fixed-Point Neural Network Inside a Reactive Omni Contract for Sub-2s DeFi Volatility-Cascade Protection  
**Workspace:** `E:\earn-your-living\projects\reactive-arbitrum-build\`  
**Audit Date:** 2026-12-02 UTC  
**Hackathon:** **Reactive Omni Buildathon** (DoraHacks `id=2472`, `https://dorahacks.io/hackathon/reactive-omni-buildathon/detail`)  
**Submission Deadline:** **Saturday, Dec 5, 2026 at 20:00 UTC**  
**Target Tracks:**
1. **Primary Track — Reactive Meets AI (`$1,000 USD` in REACT, 1st place):** *"Bring a neural network into the loop and show us how it works alongside Reactive... One rule: the AI has to be part of the running system, not just the tool you used to build it."*
2. **Secondary Synergy — Every Second Counts (`$2,000` 1st / `$250` 2nd in REACT):** *"Time-sensitive DeFi on Unichain Sepolia and/or Base Sepolia... Latency numbers measured across the full loop, showing why the idea needs Reactive Omni."*

*(Gate Audit Note: Arbitrum Open House Dubai on HackQuest was verified live on 2026-12-02 UTC as `Status: Upcoming`, `Un Open 1489 days left`, placeholder dates `Dec 30, 2030`, `TBD` breakdown — aborted cleanly per 10-min Gate Rule.)*

---

## 1. Verified Reactive Omni Network Constants & Ground Rules

Source: `https://dev.reactive.network/origins-and-destinations` & `Reactive-Network/reactive-lib-omni` (verified live 2026-12-02 UTC).

| Network | Chain ID | Live RPC | Reactive Contract |
|---|---:|---|---|
| **Reactive Lasna Testnet (Omni)** | `5318007` | `https://lasna-rpc.rnk.dev/` | System Contract: `0x8888888888888888888888888888888888888888` |
| **Base Sepolia (Origin + Destination)** | `84532` | `https://sepolia.base.org` | Callback Proxy: `0x476F44b11F5C942c58f4c8E3d0300E5710743585` |
| **Unichain Sepolia (Optional)** | `1301` | `https://sepolia.unichain.org` | Callback Proxy: `0x775c9B990ADe401060B78D0e98684eEf8d2466C1` |
| **Lasna `lREACT` Faucet (on Base Sepolia)** | `84532` | Send `0.05–0.1` Base Sepolia ETH (`request(address)`) | `0x2afaFD298b23b62760711756088F75B7409f5967` (`1 ETH = 100 lREACT`) |

### Mandatory Judging & Technical Requirements
1. **Execution (Gate — 25%):** Must have real deployed contract addresses + real on-chain transaction hashes showing the complete loop (`Origin Event on Base Sepolia -> Reactive Tx on Lasna -> Callback Tx on Base Sepolia`).
2. **Integration (25%):** Reactive Omni contract must do real core work — our `NeuroGuardReactive.sol` runs the **entire quantized PyTorch neural network forward pass (`6 -> 12 -> 3` fixed-point `int256` ReLU MLP)** directly inside `react(LogRecord calldata log) external onlySystem` and calls native Omni `SYSTEM.requestCallbackV_1_0(...)` (zero legacy `vm` modifier, zero deprecated `emit Callback`).
3. **Usefulness (25%):** Protects AMM/DeFi vault LPs against rapid liquidation & toxic-flow cascades on Base Sepolia (200ms blocks) by autonomously shifting LP->Safe Reserve (`20% -> 55% -> 90%`) and dynamically widening swap fees (`30 -> 80 -> 250 bps`) in ~1–2 seconds without centralized keepers.
4. **Craft (25%):** Open-source public GitHub repo (`beaaan/neuroguard-omni`), clean Foundry tests + PyTorch<->Solidity bit-exact parity proof, interactive live web console, reproducible deploy scripts, and `<3 min` HD demo video.
5. **Base Sepolia 200ms Block Ground Rule:** ALL timers, EWMA decay rates, velocity denominators, and cooldowns strictly use **`block.timestamp` (seconds)**, NEVER `block.number`!

---

## 2. System Architecture

```
┌────────────────────────────────────────────────────────────────────────────┐
│  BASE SEPOLIA (Chain 84532 · 200ms blocks) — ORIGIN                        │
│  BasePoolOracle.sol                                                        │
│  • Records AMM price/liquidity/utilization swaps (timestamp-normalized)    │
│  • Emits MarketTelemetry(priceBps, ewmaVolBps, imbalanceBps,               │
│                          tickVelocityBps, utilBps, shockRecency, ts)       │
└───────────────────────────────┬────────────────────────────────────────────┘
                                │ Subscribed via SYSTEM.subscribe(84532, ...)
┌───────────────────────────────▼────────────────────────────────────────────┐
│  REACTIVE LASNA OMNI (Chain 5318007 · ~1s CometBFT instant finality)       │
│  NeuroGuardReactive.sol (inherits official AbstractReactive)               │
│  • Triggered autonomously by SYSTEM (0x8888...8888) via onlySystem         │
│  • Runs REAL quantized PyTorch 6->12->3 fixed-point neural network         │
│    forward pass (int256 SCALE=1e6, exact ReLU) ON-CHAIN inside react()!    │
│  • Classifies regime: 0=NORMAL | 1=CAUTION | 2=CASCADE_PROTECT             │
│  • Enforces timestamp cooldown & calls SYSTEM.requestCallbackV_1_0(...)    │
└───────────────────────────────┬────────────────────────────────────────────┘
                                │ Relayed via Base Sepolia Callback Proxy
                                │ (0x476F44b11F5C942c58f4c8E3d0300E5710743585)
┌───────────────────────────────▼────────────────────────────────────────────┐
│  BASE SEPOLIA (Chain 84532) — DESTINATION                                  │
│  SentinelVault.sol (inherits official AbstractCallback)                    │
│  • Verifies onlyServiceProvider + onlyCallbackSender(reactiveAddr)         │
│  • Rebalances active LP vs Safe Stable Reserve (20% / 55% / 90% safe)      │
│  • Updates dynamic swap fee (30 / 80 / 250 bps) & toxic-flow pause         │
│  • Records exact on-chain loop latency: block.timestamp - originTimestamp  │
└────────────────────────────────────────────────────────────────────────────┘
```

---

## 3. Deliverables & Verification Checklist

1. **PyTorch Training & Quantization (`ml/train_neuroguard.py`):**
   - Fetches 5,000 real hourly ETHUSDT perpetual OHLCV + funding bars from Binance Futures public API.
   - Trains a 3-class volatility-cascade risk classifier (`6 -> 12 -> 3` ReLU MLP) with strict chronological purged split (`72h` embargo, zero leakage).
   - Quantizes weights/biases/scaler to exact `int256` (`SCALE = 1_000_000`), audits floating-point vs quantized integer accuracy/macro-F1/ROC-AUC out-of-sample, and generates `contracts/src/NeuralWeights.sol` + 10 exact integer parity vectors (`ml/parity_vectors.json`).
2. **Foundry Contracts & Tests (`contracts/`):**
   - Compiled with `solc 0.8.29` against official `Reactive-Network/reactive-lib-omni`.
   - `forge test -vv`: unit tests, full end-to-end mocked-SYSTEM origin->reactive->callback loop, 10-vector bit-exact PyTorch<->Solidity integer parity test (`0` ULP diff!), authorization & cooldown security tests, fuzz tests, and gas report.
   - `contracts/script/DeployNeuroGuard.s.sol` + `scripts/run-live-testnet-loop.sh`: turnkey live Base Sepolia + Reactive Lasna deployment and real loop tx-hash capture.
3. **Live Institutional Web Console (`web/`):**
   - React 19 + Vite + Tailwind v4 + Recharts + `viem` reading live Base Sepolia & Reactive Lasna RPCs + live Binance ETHUSDT market telemetry.
   - Interactive Neural Forward-Pass Inspector (`6 -> 12 -> 3` exact BigInt fixed-point matching Solidity!), Vault Allocation & Dynamic Fee Telemetry, Omni 1s vs Legacy 7s Latency Proof, and Transparent ML Model Card.
4. **Demo Video & Morning Handoff:**
   - Playwright E2E + visual screenshot audit + `<3 min` H.264 1280×720 MP4 demo video (`artifacts/neuroguard-omni-demo.mp4`).
   - Local-only gitignored `HANDOFF.md` with exact 2-minute morning steps (drip 0.1 Base Sepolia ETH -> run 1-command live deploy+loop script to record live Base Sepolia & Lasna ReactScan tx hashes -> submit on DoraHacks before Sat Dec 5 `20:00 UTC`).
