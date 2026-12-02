import quantizedWeightsJson from '../../ml/quantized_weights.json';

export const SCALE = 1_000_000n;
export const Z_CLAMP = 4_000_000n;

export type RegimeId = 0 | 1 | 2;

export interface QuantizedModel {
  scale: number;
  feature_names: string[];
  regime_names: string[];
  mean_int: number[];
  inv_std_int: number[];
  w1_int: number[][];
  b1_int: number[];
  w2_int: number[][];
  b2_int: number[];
  parity_vectors: Array<{
    x_raw_bps: number[];
    x_int: number[];
    true_label: number;
    expected_regime: number;
    expected_logits: number[];
    expected_risk_score: number;
  }>;
  report: {
    version: string;
    trained_at_utc: string;
    dataset: {
      symbol: string;
      source: string;
      total_bars: number;
      train_samples: number;
      val_samples: number;
      test_samples: number;
      embargo_hours: number;
      horizon_hours: number;
    };
    architecture: string;
    metrics_oos: {
      fp32_accuracy: number;
      int256_accuracy: number;
      fp32_int256_agreement: number;
      fp32_macro_f1: number;
      int256_macro_f1: number;
      naive_baseline_accuracy: number;
      naive_baseline_macro_f1: number;
      cascade_protection_recall_ge_caution: number;
    };
    training_seconds: number;
  };
}

export const MODEL = quantizedWeightsJson as QuantizedModel;

export interface VaultPolicy {
  regime: RegimeId;
  name: 'NORMAL' | 'CAUTION' | 'CASCADE_PROTECT';
  label: string;
  lpAllocationPct: number;
  safeReservePct: number;
  dynamicFeeBps: number;
  toxicSwapGuard: boolean;
  maxSwapSizePct: number;
  accentHex: string;
}

export const VAULT_POLICIES: Record<RegimeId, VaultPolicy> = {
  0: {
    regime: 0,
    name: 'NORMAL',
    label: 'Normal Yield Mode',
    lpAllocationPct: 80,
    safeReservePct: 20,
    dynamicFeeBps: 30,
    toxicSwapGuard: false,
    maxSwapSizePct: 25,
    accentHex: '#2DD4BF',
  },
  1: {
    regime: 1,
    name: 'CAUTION',
    label: 'Caution De-Risking',
    lpAllocationPct: 45,
    safeReservePct: 55,
    dynamicFeeBps: 80,
    toxicSwapGuard: false,
    maxSwapSizePct: 12,
    accentHex: '#F59E0B',
  },
  2: {
    regime: 2,
    name: 'CASCADE_PROTECT',
    label: 'Cascade Protection',
    lpAllocationPct: 10,
    safeReservePct: 90,
    dynamicFeeBps: 250,
    toxicSwapGuard: true,
    maxSwapSizePct: 3,
    accentHex: '#F43F5E',
  },
};

export interface InferenceResult {
  xInt: [bigint, bigint, bigint, bigint, bigint, bigint];
  zNorm: [bigint, bigint, bigint, bigint, bigint, bigint];
  hiddenRelu: bigint[];
  logits: [bigint, bigint, bigint];
  probabilities: [number, number, number];
  regime: RegimeId;
  riskScore: bigint;
  policy: VaultPolicy;
}

export function bpsToScaledInt(bps: number): bigint {
  return BigInt(Math.round(bps * 1_000_000));
}

/**
 * Deterministic bit-exact mirror of contracts/src/NeuralWeights.sol::infer().
 * Uses signed BigInt arithmetic with truncation-toward-zero division identical to EVM int256.
 */
export function inferFixedPoint(
  xIntInput: readonly bigint[],
  model: QuantizedModel = MODEL
): InferenceResult {
  if (xIntInput.length !== 6) {
    throw new Error(`Expected 6 input features, got ${xIntInput.length}`);
  }

  const xInt = xIntInput.slice(0, 6) as [bigint, bigint, bigint, bigint, bigint, bigint];
  const zArr: bigint[] = [];

  for (let j = 0; j < 6; j++) {
    const mean = BigInt(model.mean_int[j]);
    const invStd = BigInt(model.inv_std_int[j]);
    let v = ((xInt[j] - mean) * invStd) / SCALE;
    if (v > Z_CLAMP) v = Z_CLAMP;
    else if (v < -Z_CLAMP) v = -Z_CLAMP;
    zArr.push(v);
  }

  const hiddenRelu: bigint[] = [];
  for (let i = 0; i < 12; i++) {
    let acc = BigInt(model.b1_int[i]);
    for (let j = 0; j < 6; j++) {
      acc += (BigInt(model.w1_int[i][j]) * zArr[j]) / SCALE;
    }
    hiddenRelu.push(acc > 0n ? acc : 0n);
  }

  const logitsArr: bigint[] = [];
  for (let k = 0; k < 3; k++) {
    let acc = BigInt(model.b2_int[k]);
    for (let i = 0; i < 12; i++) {
      acc += (BigInt(model.w2_int[k][i]) * hiddenRelu[i]) / SCALE;
    }
    logitsArr.push(acc);
  }

  let regime: RegimeId = 0;
  if (logitsArr[1] > logitsArr[regime]) regime = 1;
  if (logitsArr[2] > logitsArr[regime]) regime = 2;

  const riskScore = logitsArr[2] - logitsArr[0];

  // Softmax probabilities strictly for display (regime decision uses exact int256 argmax above)
  const floatLogits = logitsArr.map((v) => Number(v) / 1_000_000);
  const maxL = Math.max(...floatLogits);
  const exps = floatLogits.map((v) => Math.exp(v - maxL));
  const sumExp = exps[0] + exps[1] + exps[2];
  const probabilities: [number, number, number] = [
    exps[0] / sumExp,
    exps[1] / sumExp,
    exps[2] / sumExp,
  ];

  return {
    xInt,
    zNorm: zArr as [bigint, bigint, bigint, bigint, bigint, bigint],
    hiddenRelu,
    logits: logitsArr as [bigint, bigint, bigint],
    probabilities,
    regime,
    riskScore,
    policy: VAULT_POLICIES[regime],
  };
}

export function inferFromBps(
  rawBps: readonly [number, number, number, number, number, number],
  model: QuantizedModel = MODEL
): InferenceResult {
  return inferFixedPoint(rawBps.map(bpsToScaledInt), model);
}

export interface FeatureSpec {
  index: number;
  key: string;
  label: string;
  unit: string;
  min: number;
  max: number;
  step: number;
  description: string;
}

export const FEATURE_SPECS: FeatureSpec[] = [
  {
    index: 0,
    key: 'abs_ret_1h_bps',
    label: '1h Price Return |ΔP|',
    unit: 'bps',
    min: 0,
    max: 600,
    step: 5,
    description: 'Absolute 1-hour ETHUSDT spot/perp return magnitude in basis points.',
  },
  {
    index: 1,
    key: 'ewma_vol_24h_bps',
    label: '24h Parkinson Volatility',
    unit: 'bps',
    min: 100,
    max: 2500,
    step: 10,
    description: '24h high-low Parkinson range volatility proxy tracked in BasePoolOracle.',
  },
  {
    index: 2,
    key: 'pool_imbalance_bps',
    label: 'Pool Imbalance',
    unit: 'bps',
    min: 0,
    max: 4000,
    step: 20,
    description: 'Net directional buy/sell order-flow & inventory skew on Base LP pool.',
  },
  {
    index: 3,
    key: 'tick_velocity_bps',
    label: 'Tick Velocity',
    unit: 'bps',
    min: 0,
    max: 250,
    step: 2,
    description: 'Timestamp-normalized tick acceleration (200ms Base Sepolia safe).',
  },
  {
    index: 4,
    key: 'utilization_bps',
    label: 'Liquidity Utilization',
    unit: 'bps',
    min: 500,
    max: 9500,
    step: 50,
    description: 'Active pool turnover / depth utilization ratio in basis points.',
  },
  {
    index: 5,
    key: 'shock_recency_bps',
    label: 'Shock Recency Decay',
    unit: 'bps',
    min: 0,
    max: 10000,
    step: 100,
    description: 'Exponential timestamp decay since last >1.5% volatility shock.',
  },
];

export interface OhlcvBar {
  openTime: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  takerBuyVolume: number;
}

/**
 * Computes the exact 6 causal on-chain features from a chronological list of >= 30 hourly OHLCV bars,
 * matching ml/train_neuroguard.py so live ETHUSDT telemetry feeds directly into the on-chain MLP.
 */
export function computeLiveFeaturesFromBars(bars: OhlcvBar[]): [number, number, number, number, number, number] {
  if (bars.length < 30) {
    throw new Error(`Need at least 30 hourly bars, got ${bars.length}`);
  }
  const n = bars.length;
  const last = bars[n - 1];
  const prev = bars[n - 2];

  // f0: abs_ret_1h_bps
  const f0 = Math.abs((last.close - prev.close) / prev.close) * 10_000;

  // f1: 24h Parkinson range volatility in bps (sqrt(mean(ln(H/L)^2)/(4 ln 2)) * sqrt(24) * 10000)
  const slice24 = bars.slice(n - 24);
  const parkMean =
    slice24.reduce((acc, b) => {
      const r = Math.log(Math.max(b.high, 1e-9) / Math.max(b.low, 1e-9));
      return acc + r * r;
    }, 0) /
    (24 * 4 * Math.LN2);
  const f1 = Math.sqrt(Math.max(parkMean, 0)) * Math.sqrt(24) * 10_000;

  // f2: pool_imbalance_bps = |2*takerBuy/vol - 1| * 10000
  const takerRatio = last.volume > 0 ? last.takerBuyVolume / last.volume : 0.5;
  const f2 = Math.abs(2 * takerRatio - 1) * 10_000;

  // f3: tick_velocity_bps = |(close - open)/open| * 10000 * 0.5 + |ret_1h - ret_prev| * 5000
  const prev2 = bars[n - 3];
  const ret1 = (last.close - prev.close) / prev.close;
  const ret0 = (prev.close - prev2.close) / prev2.close;
  const f3 = (Math.abs((last.close - last.open) / last.open) * 0.5 + Math.abs(ret1 - ret0) * 0.5) * 10_000;

  // f4: utilization_bps = clip(vol / median_vol_24h * 2500, 0, 10000)
  const vols = slice24.map((b) => b.volume).sort((a, b) => a - b);
  const medVol = vols[Math.floor(vols.length / 2)] || 1;
  const f4 = Math.min(10_000, Math.max(0, (last.volume / medVol) * 2500));

  // f5: shock_recency_bps = 10000 * exp(-hours_since_shock / 6) where shock is |ret| >= 150 bps
  let hoursSinceShock = 48;
  for (let i = n - 1; i >= 1; i--) {
    const rBps = Math.abs((bars[i].close - bars[i - 1].close) / bars[i - 1].close) * 10_000;
    if (rBps >= 150) {
      hoursSinceShock = n - 1 - i;
      break;
    }
  }
  const f5 = 10_000 * Math.exp(-hoursSinceShock / 6);

  return [
    Math.round(f0 * 100) / 100,
    Math.round(f1 * 100) / 100,
    Math.round(f2 * 100) / 100,
    Math.round(f3 * 100) / 100,
    Math.round(f4 * 100) / 100,
    Math.round(f5 * 100) / 100,
  ];
}
