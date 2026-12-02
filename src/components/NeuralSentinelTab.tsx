import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Activity, AlertTriangle, RefreshCw, ShieldAlert, ShieldCheck, Sliders } from 'lucide-react';
import {
  FEATURE_SPECS,
  inferFromBps,
  type InferenceResult,
} from '../lib/neuralEngine';
import type { LiveMarketResponse } from '../types';

interface Props {
  featuresBps: [number, number, number, number, number, number];
  setFeaturesBps: (next: [number, number, number, number, number, number]) => void;
  market: LiveMarketResponse | null;
  modeLabel: string;
  setModeLabel: (label: string) => void;
  onSyncLive: () => void;
}

const PRESETS: Array<{
  id: string;
  label: string;
  values: [number, number, number, number, number, number];
}> = [
  { id: 'calm', label: 'Calm Liquidity', values: [18, 280, 210, 12, 1600, 150] },
  { id: 'caution', label: 'Volatility Spike', values: [115, 790, 1420, 48, 3900, 4200] },
  { id: 'cascade', label: 'Flash Crash Cascade', values: [380, 1450, 3200, 145, 7800, 9200] },
];

function formatScaledInt(v: bigint): string {
  const neg = v < 0n;
  const abs = neg ? -v : v;
  const whole = abs / 1_000_000n;
  const frac = (abs % 1_000_000n).toString().padStart(6, '0').slice(0, 3);
  return `${neg ? '-' : '+'}${whole}.${frac}`;
}

export function NeuralSentinelTab({
  featuresBps,
  setFeaturesBps,
  market,
  modeLabel,
  setModeLabel,
  onSyncLive,
}: Props) {
  const result: InferenceResult = inferFromBps(featuresBps);
  const { policy } = result;

  const maxHidden = Math.max(
    1,
    ...result.hiddenRelu.map((v) => Number(v) / 1_000_000)
  );

  const RegimeIcon =
    result.regime === 2
      ? ShieldAlert
      : result.regime === 1
        ? AlertTriangle
        : ShieldCheck;

  const updateFeature = (idx: number, val: number) => {
    const copy = [...featuresBps] as [number, number, number, number, number, number];
    copy[idx] = val;
    setFeaturesBps(copy);
    setModeLabel('Custom Simulation');
  };

  return (
    <div className="space-y-6">
      {/* Top 4 KPI strip */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div
          className="rounded-xl border bg-[#10151D] p-4"
          style={{ borderColor: `${policy.accentHex}55` }}
        >
          <div className="flex items-center justify-between text-xs text-[#94A3B8]">
            <span>Predicted Vault Regime</span>
            <RegimeIcon className="h-4 w-4" style={{ color: policy.accentHex }} />
          </div>
          <div
            className="mt-2 text-2xl font-bold tracking-tight"
            style={{ color: policy.accentHex }}
            data-testid="predicted-regime"
          >
            {policy.name}
          </div>
          <div className="mt-1 text-xs text-[#94A3B8]">{policy.label}</div>
        </div>

        <div className="rounded-xl border border-[#1F2937] bg-[#10151D] p-4">
          <div className="flex items-center justify-between text-xs text-[#94A3B8]">
            <span>LP / Safe Reserve Split</span>
            <span className="font-mono-num text-[11px] text-[#64748B]">SentinelVault</span>
          </div>
          <div className="font-mono-num mt-2 text-2xl font-semibold text-[#E6EDF3]">
            {policy.lpAllocationPct}% / {policy.safeReservePct}%
          </div>
          <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-[#1C2430]">
            <div
              className="h-full transition-[width] duration-200"
              style={{
                width: `${policy.safeReservePct}%`,
                backgroundColor: policy.accentHex,
              }}
            />
          </div>
        </div>

        <div className="rounded-xl border border-[#1F2937] bg-[#10151D] p-4">
          <div className="flex items-center justify-between text-xs text-[#94A3B8]">
            <span>Dynamic Fee / Swap Guard</span>
            <span className="font-mono-num text-[11px] text-[#64748B]">Timestamped</span>
          </div>
          <div className="font-mono-num mt-2 text-2xl font-semibold text-[#E6EDF3]">
            {policy.dynamicFeeBps} bps
          </div>
          <div className="mt-1 text-xs text-[#94A3B8]">
            {policy.toxicSwapGuard
              ? 'Toxic-Flow Guard ACTIVE (120s)'
              : `Normal Routing (max ${policy.maxSwapSizePct}% swap)`}
          </div>
        </div>

        <div className="rounded-xl border border-[#1F2937] bg-[#10151D] p-4">
          <div className="flex items-center justify-between text-xs text-[#94A3B8]">
            <span>On-Chain Risk Score (int256)</span>
            <span className="font-mono-num text-[11px] text-[#64748B]">L2 - L0</span>
          </div>
          <div
            className="font-mono-num mt-2 text-2xl font-semibold"
            style={{ color: policy.accentHex }}
          >
            {formatScaledInt(result.riskScore)}
          </div>
          <div className="font-mono-num mt-1 text-xs text-[#94A3B8]">
            raw: {result.riskScore.toString()}
          </div>
        </div>
      </div>

      {/* Main 2-column grid */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left: Telemetry Inputs + Presets */}
        <div className="space-y-4 rounded-xl border border-[#1F2937] bg-[#10151D] p-5 lg:col-span-6">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1F2937] pb-3">
            <div className="flex items-center gap-2">
              <Sliders className="h-4 w-4 text-[#2DD4BF]" />
              <h2 className="text-base font-semibold text-[#E6EDF3]">
                BasePoolOracle Telemetry Vector (6 Features)
              </h2>
            </div>
            <span className="font-mono-num rounded bg-[#161E29] px-2 py-0.5 text-xs text-[#94A3B8]">
              {modeLabel}
            </span>
          </div>

          {/* Preset buttons */}
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={onSyncLive}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#2DD4BF]/40 bg-[#2DD4BF]/10 px-3 py-1.5 text-xs font-medium text-[#5EEAD4] transition-colors duration-150 hover:bg-[#2DD4BF]/20"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Sync Live ETHUSDT
            </button>
            {PRESETS.map((p) => (
              <button
                key={p.id}
                type="button"
                data-testid={`preset-${p.id}`}
                onClick={() => {
                  setFeaturesBps(p.values);
                  setModeLabel(p.label);
                }}
                className="rounded-lg border border-[#263244] bg-[#141B24] px-3 py-1.5 text-xs font-medium text-[#CBD5E1] transition-colors duration-150 hover:border-[#3B4B63] hover:text-white"
              >
                {p.label}
              </button>
            ))}
          </div>

          {/* 6 feature sliders */}
          <div className="space-y-4 pt-1">
            {FEATURE_SPECS.map((spec) => {
              const val = featuresBps[spec.index];
              const zVal = Number(result.zNorm[spec.index]) / 1_000_000;
              return (
                <div key={spec.key} className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-[#E2E8F0]">{spec.label}</span>
                    <div className="font-mono-num flex items-center gap-3">
                      <span className="text-[#64748B]">z = {zVal >= 0 ? `+${zVal.toFixed(2)}` : zVal.toFixed(2)}</span>
                      <span className="font-semibold text-[#E6EDF3]">
                        {val.toFixed(0)} {spec.unit}
                      </span>
                    </div>
                  </div>
                  <input
                    type="range"
                    aria-label={spec.label}
                    className="ng-slider"
                    min={spec.min}
                    max={spec.max}
                    step={spec.step}
                    value={Math.min(spec.max, Math.max(spec.min, val))}
                    onChange={(e) => updateFeature(spec.index, Number(e.target.value))}
                  />
                </div>
              );
            })}
          </div>
        </div>

        {/* Right: On-Chain Fixed-Point Neural Execution Visualizer */}
        <div className="space-y-5 rounded-xl border border-[#1F2937] bg-[#10151D] p-5 lg:col-span-6">
          <div className="flex items-center justify-between border-b border-[#1F2937] pb-3">
            <div className="flex items-center gap-2">
              <Activity className="h-4 w-4 text-[#2DD4BF]" />
              <h2 className="text-base font-semibold text-[#E6EDF3]">
                NeuroGuardReactive — On-Chain 6 → 12 ReLU → 3 Engine
              </h2>
            </div>
            <span className="font-mono-num text-xs text-[#64748B]">int256 SCALE=1e6</span>
          </div>

          {/* Hidden layer 12-neuron ReLU activations */}
          <div>
            <div className="mb-2 flex items-center justify-between text-xs text-[#94A3B8]">
              <span>Hidden Layer Activations (12 ReLU Neurons)</span>
              <span className="font-mono-num">
                {result.hiddenRelu.filter((v) => v > 0n).length}/12 active
              </span>
            </div>
            <div className="grid grid-cols-6 gap-2 sm:grid-cols-12">
              {result.hiddenRelu.map((act, idx) => {
                const floatAct = Number(act) / 1_000_000;
                const intensity = Math.min(1, floatAct / maxHidden);
                const isActive = act > 0n;
                return (
                  <div
                    key={idx}
                    className="flex flex-col items-center rounded-lg border border-[#1E293B] bg-[#0C1017] p-1.5"
                    title={`h[${idx}] = ${act.toString()} (${floatAct.toFixed(3)})`}
                  >
                    <div className="flex h-14 w-full items-end overflow-hidden rounded bg-[#141B24]">
                      <div
                        className="w-full transition-[height] duration-150"
                        style={{
                          height: `${Math.max(isActive ? 10 : 0, Math.round(intensity * 100))}%`,
                          backgroundColor: isActive ? policy.accentHex : '#1E293B',
                          opacity: isActive ? 0.35 + intensity * 0.65 : 0.25,
                        }}
                      />
                    </div>
                    <span className="font-mono-num mt-1 text-[10px] text-[#94A3B8]">h{idx}</span>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Output class logits */}
          <div className="space-y-3">
            <div className="flex items-center justify-between text-xs text-[#94A3B8]">
              <span>Output Regime Logits (Bit-Exact EVM int256 Argmax)</span>
              <span className="font-mono-num">0-ULP Parity</span>
            </div>

            {(
              [
                { idx: 0, name: 'NORMAL', color: '#2DD4BF' },
                { idx: 1, name: 'CAUTION', color: '#F59E0B' },
                { idx: 2, name: 'CASCADE_PROTECT', color: '#F43F5E' },
              ] as const
            ).map((cls) => {
              const probPct = result.probabilities[cls.idx] * 100;
              const isWinner = result.regime === cls.idx;
              return (
                <div
                  key={cls.name}
                  className="rounded-lg border bg-[#0C1017] p-3"
                  style={{
                    borderColor: isWinner ? `${cls.color}88` : '#1E293B',
                  }}
                >
                  <div className="flex items-center justify-between text-xs">
                    <div className="flex items-center gap-2">
                      <span
                        className="font-semibold"
                        style={{ color: isWinner ? cls.color : '#CBD5E1' }}
                      >
                        {cls.name}
                      </span>
                      {isWinner && (
                        <span
                          className="font-mono-num rounded px-1.5 py-0.5 text-[10px] font-semibold"
                          style={{
                            backgroundColor: `${cls.color}22`,
                            color: cls.color,
                          }}
                        >
                          ARGMAX
                        </span>
                      )}
                    </div>
                    <div className="font-mono-num flex items-center gap-3">
                      <span className="text-[#94A3B8]">
                        logit {result.logits[cls.idx].toString()}
                      </span>
                      <span className="w-12 text-right font-semibold text-[#E6EDF3]">
                        {probPct.toFixed(1)}%
                      </span>
                    </div>
                  </div>
                  <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-[#18202C]">
                    <div
                      className="h-full transition-[width] duration-200"
                      style={{
                        width: `${probPct.toFixed(1)}%`,
                        backgroundColor: cls.color,
                      }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Live 24h ETHUSDT Market Context Chart */}
      <div className="rounded-xl border border-[#1F2937] bg-[#10151D] p-5">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-[#E6EDF3]">
              Live ETHUSDT 24h Price &amp; Volatility Telemetry
            </h2>
            <p className="text-xs text-[#94A3B8]">
              {market
                ? `Source: ${market.source} · Current $${market.priceUsd.toLocaleString()} (${market.change24hPct >= 0 ? '+' : ''}${market.change24hPct}% 24h)`
                : 'Connecting to live Binance ETHUSDT hourly feed...'}
            </p>
          </div>
          {market && (
            <div className="font-mono-num text-xs text-[#94A3B8]">
              Live ETHUSDT Regime:{' '}
              <span className="font-semibold text-[#E6EDF3]">{market.inference.regimeName}</span>
            </div>
          )}
        </div>

        <div className="h-60 w-full">
          {market && market.series24h.length > 0 ? (
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={market.series24h} margin={{ top: 8, right: 16, left: 0, bottom: 0 }}>
                <defs>
                  <linearGradient id="ethPriceGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#2DD4BF" stopOpacity={0.32} />
                    <stop offset="95%" stopColor="#2DD4BF" stopOpacity={0.0} />
                  </linearGradient>
                </defs>
                <CartesianGrid stroke="#1C2430" strokeDasharray="3 3" vertical={false} />
                <XAxis
                  dataKey="timeUtc"
                  stroke="#64748B"
                  tick={{ fill: '#94A3B8', fontSize: 11 }}
                  tickLine={false}
                />
                <YAxis
                  domain={['auto', 'auto']}
                  stroke="#64748B"
                  tick={{ fill: '#94A3B8', fontSize: 11 }}
                  tickLine={false}
                  tickFormatter={(v) => `$${v}`}
                  width={62}
                />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#0C1017',
                    borderColor: '#263244',
                    borderRadius: '8px',
                    fontSize: '12px',
                  }}
                />
                <Area
                  type="monotone"
                  dataKey="price"
                  name="ETHUSDT ($)"
                  stroke="#2DD4BF"
                  strokeWidth={2}
                  fill="url(#ethPriceGrad)"
                />
              </AreaChart>
            </ResponsiveContainer>
          ) : (
            <div className="flex h-full items-center justify-center text-sm text-[#64748B]">
              Loading live 24h market telemetry...
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
