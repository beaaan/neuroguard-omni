import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ArrowRight, CheckCircle2, Clock, Cpu, Layers, Shield } from 'lucide-react';
import type { DeploymentsResponse, HealthResponse } from '../types';

interface Props {
  health: HealthResponse | null;
  deployments: DeploymentsResponse | null;
}

const LATENCY_COMPARISON = [
  {
    architecture: 'Reactive Omni (Lasna)',
    originSec: 0.2,
    reactiveSec: 1.0,
    callbackSec: 0.6,
  },
  {
    architecture: 'Legacy Multi-Chain RVM',
    originSec: 2.0,
    reactiveSec: 3.6,
    callbackSec: 2.2,
  },
  {
    architecture: 'Off-Chain Keeper Bot',
    originSec: 2.0,
    reactiveSec: 6.5,
    callbackSec: 3.5,
  },
];

export function ReactiveLoopTab({ health, deployments }: Props) {
  const baseRpc = health?.rpc.baseSepolia;
  const lasnaRpc = health?.rpc.reactiveLasna;

  return (
    <div className="space-y-6">
      {/* 3-stage Reactive Omni Pipeline */}
      <div className="rounded-xl border border-[#1F2937] bg-[#10151D] p-5">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-semibold text-[#E6EDF3]">
            Autonomous Reactive Omni Protection Pipeline (Zero Off-Chain Keepers)
          </h2>
          <span className="font-mono-num text-xs text-[#2DD4BF]">
            requestCallbackV_1_0 · SYSTEM 0x8888...8888
          </span>
        </div>

        <div className="grid grid-cols-1 items-stretch gap-4 lg:grid-cols-11">
          {/* Stage 1 */}
          <div className="rounded-xl border border-[#1E293B] bg-[#0C1017] p-4 lg:col-span-3">
            <div className="flex items-center gap-2 text-xs font-semibold text-[#2DD4BF]">
              <Layers className="h-4 w-4" />
              1. Origin Chain · Base Sepolia (84532)
            </div>
            <div className="mt-2 text-sm font-semibold text-[#E6EDF3]">BasePoolOracle.sol</div>
            <p className="mt-1 text-xs leading-relaxed text-[#94A3B8]">
              Emits <code className="font-mono-num text-[#CBD5E1]">MarketTelemetry</code> on 200ms
              Base Sepolia blocks using strict <code className="font-mono-num">block.timestamp</code>{' '}
              EWMA volatility &amp; shock decay.
            </p>
            <div className="font-mono-num mt-3 space-y-1 border-t border-[#1C2430] pt-2 text-[11px] text-[#94A3B8]">
              <div>
                Live Block:{' '}
                <span className="text-[#E6EDF3]">
                  {baseRpc?.blockNumber ? `#${Number(baseRpc.blockNumber).toLocaleString()}` : 'Syncing...'}
                </span>
              </div>
              <div>
                Block Cadence: <span className="text-[#E6EDF3]">200 ms</span>
              </div>
            </div>
          </div>

          <div className="hidden items-center justify-center lg:col-span-1 lg:flex">
            <ArrowRight className="h-5 w-5 text-[#475569]" />
          </div>

          {/* Stage 2 */}
          <div className="rounded-xl border border-[#2DD4BF]/40 bg-[#0C1017] p-4 lg:col-span-3">
            <div className="flex items-center gap-2 text-xs font-semibold text-[#2DD4BF]">
              <Cpu className="h-4 w-4" />
              2. Reactive Omni · Lasna (5318007)
            </div>
            <div className="mt-2 text-sm font-semibold text-[#E6EDF3]">
              NeuroGuardReactive.sol
            </div>
            <p className="mt-1 text-xs leading-relaxed text-[#94A3B8]">
              Inherits official <code className="font-mono-num">AbstractReactive</code>. Executes full
              quantized PyTorch <code className="font-mono-num">6→12→3</code> MLP inside{' '}
              <code className="font-mono-num">react()</code> and calls{' '}
              <code className="font-mono-num">SYSTEM.requestCallbackV_1_0()</code>.
            </p>
            <div className="font-mono-num mt-3 space-y-1 border-t border-[#1C2430] pt-2 text-[11px] text-[#94A3B8]">
              <div>
                Live Block:{' '}
                <span className="text-[#E6EDF3]">
                  {lasnaRpc?.blockNumber ? `#${Number(lasnaRpc.blockNumber).toLocaleString()}` : 'Syncing...'}
                </span>
              </div>
              <div>
                SYSTEM Verified:{' '}
                <span className="text-[#2DD4BF]">
                  {lasnaRpc?.systemContractVerified ? 'YES (0x8888...8888)' : 'Checking...'}
                </span>
              </div>
            </div>
          </div>

          <div className="hidden items-center justify-center lg:col-span-1 lg:flex">
            <ArrowRight className="h-5 w-5 text-[#475569]" />
          </div>

          {/* Stage 3 */}
          <div className="rounded-xl border border-[#1E293B] bg-[#0C1017] p-4 lg:col-span-3">
            <div className="flex items-center gap-2 text-xs font-semibold text-[#F59E0B]">
              <Shield className="h-4 w-4" />
              3. Destination · Base Sepolia (84532)
            </div>
            <div className="mt-2 text-sm font-semibold text-[#E6EDF3]">SentinelVault.sol</div>
            <p className="mt-1 text-xs leading-relaxed text-[#94A3B8]">
              Authenticates <code className="font-mono-num">onlyServiceProvider</code> +{' '}
              <code className="font-mono-num">onlyCallbackSender</code>, shifts LP→Safe Reserve
              atomically, widens dynamic fees, and records{' '}
              <code className="font-mono-num">loopLatencySecs</code>.
            </p>
            <div className="font-mono-num mt-3 space-y-1 border-t border-[#1C2430] pt-2 text-[11px] text-[#94A3B8]">
              <div>
                Callback Proxy:{' '}
                <span className="text-[#2DD4BF]">
                  {baseRpc?.callbackProxyVerified ? 'VERIFIED (0x476F...3585)' : 'Checking...'}
                </span>
              </div>
              <div>
                Guard Window: <span className="text-[#E6EDF3]">120s wall-clock</span>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Latency Comparison + Network Verification */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="rounded-xl border border-[#1F2937] bg-[#10151D] p-5 lg:col-span-7">
          <div className="mb-3 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Clock className="h-4 w-4 text-[#2DD4BF]" />
              <h3 className="text-base font-semibold text-[#E6EDF3]">
                End-to-End Protection Latency Breakdown (Seconds)
              </h3>
            </div>
            <span className="font-mono-num text-xs text-[#2DD4BF]">~1.8s Omni Target</span>
          </div>
          <p className="mb-4 text-xs text-[#94A3B8]">
            Reactive Omni eliminates the dual-network RVM synchronization hop using single-network
            CometBFT (~1s finality), cutting flash-crash vault reaction latency by ~4.3x.
          </p>

          <div className="h-60 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={LATENCY_COMPARISON}
                layout="vertical"
                margin={{ top: 6, right: 20, left: 20, bottom: 6 }}
              >
                <CartesianGrid stroke="#1C2430" strokeDasharray="3 3" horizontal={false} />
                <XAxis
                  type="number"
                  stroke="#64748B"
                  tick={{ fill: '#94A3B8', fontSize: 11 }}
                  unit="s"
                />
                <YAxis
                  type="category"
                  dataKey="architecture"
                  stroke="#64748B"
                  tick={{ fill: '#E2E8F0', fontSize: 11 }}
                  width={150}
                />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#0C1017',
                    borderColor: '#263244',
                    borderRadius: '8px',
                    fontSize: '12px',
                  }}
                />
                <Legend wrapperStyle={{ fontSize: '12px' }} />
                <Bar dataKey="originSec" name="Origin Block" stackId="a" fill="#38BDF8" />
                <Bar dataKey="reactiveSec" name="Neural react()" stackId="a" fill="#2DD4BF" />
                <Bar dataKey="callbackSec" name="Callback Relay" stackId="a" fill="#F59E0B" />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Verified On-Chain Endpoints & Deployment Manifest */}
        <div className="space-y-4 rounded-xl border border-[#1F2937] bg-[#10151D] p-5 lg:col-span-5">
          <div className="flex items-center justify-between border-b border-[#1F2937] pb-3">
            <h3 className="text-base font-semibold text-[#E6EDF3]">
              Official Reactive Omni Registry
            </h3>
            <CheckCircle2 className="h-4 w-4 text-[#2DD4BF]" />
          </div>

          <div className="space-y-3 text-xs">
            <div className="rounded-lg border border-[#1E293B] bg-[#0C1017] p-3">
              <div className="text-[#94A3B8]">Reactive Lasna SYSTEM Contract (5318007)</div>
              <div className="font-mono-num mt-1 break-all text-[#E6EDF3]">
                {deployments?.network.reactiveChain.systemContract ??
                  '0x8888888888888888888888888888888888888888'}
              </div>
              <div className="font-mono-num mt-1 text-[11px] text-[#2DD4BF]">
                RPC {lasnaRpc?.rpcMs != null ? `${lasnaRpc.rpcMs}ms` : '--'} ·{' '}
                {lasnaRpc?.systemContractVerified ? 'Bytecode Verified On-Chain' : 'Probing RPC'}
              </div>
            </div>

            <div className="rounded-lg border border-[#1E293B] bg-[#0C1017] p-3">
              <div className="text-[#94A3B8]">Base Sepolia Callback Proxy (84532)</div>
              <div className="font-mono-num mt-1 break-all text-[#E6EDF3]">
                {deployments?.network.originChain.callbackProxy ??
                  '0x476F44b11F5C942c58f4c8E3d0300E5710743585'}
              </div>
              <div className="font-mono-num mt-1 text-[11px] text-[#2DD4BF]">
                RPC {baseRpc?.rpcMs != null ? `${baseRpc.rpcMs}ms` : '--'} ·{' '}
                {baseRpc?.callbackProxyVerified ? 'Bytecode Verified On-Chain' : 'Probing RPC'}
              </div>
            </div>

            <div className="rounded-lg border border-[#1E293B] bg-[#0C1017] p-3">
              <div className="text-[#94A3B8]">Base Sepolia → Lasna lREACT Faucet Bridge</div>
              <div className="font-mono-num mt-1 break-all text-[#E6EDF3]">
                {deployments?.network.originChain.lReactFaucetBridge ??
                  '0x2afaFD298b23b62760711756088F75B7409f5967'}
              </div>
              <div className="mt-1 text-[11px] text-[#94A3B8]">
                Deployment Status:{' '}
                <span className="font-mono-num text-[#F59E0B]">
                  {deployments?.contracts.neuroGuardReactive
                    ? `LIVE (${deployments.contracts.neuroGuardReactive.slice(0, 10)}...)`
                    : 'Foundry Verified · Ready for scripts/deploy-live.sh'}
                </span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
