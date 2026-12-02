import { describe, expect, it } from 'vitest';
import {
  MODEL,
  VAULT_POLICIES,
  computeLiveFeaturesFromBars,
  inferFixedPoint,
  inferFromBps,
  type OhlcvBar,
} from '../src/lib/neuralEngine';

describe('NeuroGuard Omni — Bit-Exact Fixed-Point Neural Parity (PyTorch <-> Solidity <-> TS)', () => {
  it('matches all 10 PyTorch quantized int256 parity vectors with 0-ULP tolerance', () => {
    expect(MODEL.parity_vectors.length).toBe(10);

    for (const vec of MODEL.parity_vectors) {
      const res = inferFixedPoint(vec.x_int.map((v) => BigInt(v)));

      expect(res.regime).toBe(vec.expected_regime);
      expect(res.logits[0]).toBe(BigInt(vec.expected_logits[0]));
      expect(res.logits[1]).toBe(BigInt(vec.expected_logits[1]));
      expect(res.logits[2]).toBe(BigInt(vec.expected_logits[2]));
      expect(res.riskScore).toBe(BigInt(vec.expected_risk_score));
    }
  });

  it('produces valid probability simplex and maps each regime to the exact SentinelVault policy', () => {
    const calm = inferFromBps([12, 240, 180, 8, 1200, 120]);
    const sum = calm.probabilities[0] + calm.probabilities[1] + calm.probabilities[2];
    expect(sum).toBeCloseTo(1, 6);
    expect(calm.policy).toEqual(VAULT_POLICIES[calm.regime]);

    // Extreme flash crash vector should trigger CASCADE_PROTECT (regime 2)
    const crash = inferFromBps([420, 1850, 2900, 140, 7200, 9800]);
    expect(crash.regime).toBe(2);
    expect(crash.policy.lpAllocationPct).toBe(10);
    expect(crash.policy.safeReservePct).toBe(90);
    expect(crash.policy.dynamicFeeBps).toBe(250);
    expect(crash.policy.toxicSwapGuard).toBe(true);
  });

  it('computes 6 deterministic causal features from 30 hourly OHLCV bars', () => {
    const bars: OhlcvBar[] = Array.from({ length: 32 }, (_, idx) => {
      const base = 3000 + idx * 4;
      return {
        openTime: 1700000000000 + idx * 3600_000,
        open: base,
        high: base + 18,
        low: base - 14,
        close: base + 6,
        volume: 15000 + idx * 100,
        takerBuyVolume: 7800 + idx * 50,
      };
    });

    const features = computeLiveFeaturesFromBars(bars);
    expect(features.length).toBe(6);
    for (const v of features) {
      expect(Number.isFinite(v)).toBe(true);
      expect(v).toBeGreaterThanOrEqual(0);
    }
  });
});
