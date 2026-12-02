import { useCallback, useEffect, useState } from 'react';
import { Cpu, FileCheck2, Radio } from 'lucide-react';
import { NeuralSentinelTab } from './components/NeuralSentinelTab';
import { ReactiveLoopTab } from './components/ReactiveLoopTab';
import { ModelAuditTab } from './components/ModelAuditTab';
import type { DeploymentsResponse, HealthResponse, LiveMarketResponse } from './types';

type TabId = 'monitor' | 'loop' | 'audit';

export default function App() {
  const [activeTab, setActiveTab] = useState<TabId>('monitor');
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [market, setMarket] = useState<LiveMarketResponse | null>(null);
  const [deployments, setDeployments] = useState<DeploymentsResponse | null>(null);

  const [featuresBps, setFeaturesBps] = useState<[number, number, number, number, number, number]>([
    42, 460, 620, 21, 2350, 480,
  ]);
  const [modeLabel, setModeLabel] = useState<string>('Live ETHUSDT Sync');

  const loadData = useCallback(async (applyLiveToSliders: boolean) => {
    try {
      const [hRes, mRes, dRes] = await Promise.all([
        fetch('/api/health'),
        fetch('/api/live-market'),
        fetch('/api/deployments'),
      ]);
      if (hRes.ok) setHealth(await hRes.json());
      if (dRes.ok) setDeployments(await dRes.json());
      if (mRes.ok) {
        const mJson: LiveMarketResponse = await mRes.json();
        setMarket(mJson);
        if (applyLiveToSliders) {
          setFeaturesBps(mJson.featuresBps);
          setModeLabel('Live ETHUSDT Sync');
        }
      }
    } catch {
      // Keep existing live state on transient network hiccup
    }
  }, []);

  useEffect(() => {
    void loadData(true);
    const id = window.setInterval(() => {
      void loadData(false);
    }, 20_000);
    return () => window.clearInterval(id);
  }, [loadData]);

  const handleSyncLive = () => {
    if (market) {
      setFeaturesBps(market.featuresBps);
      setModeLabel('Live ETHUSDT Sync');
    } else {
      void loadData(true);
    }
  };

  const navItems: Array<{ id: TabId; label: string; icon: typeof Cpu }> = [
    { id: 'monitor', label: 'Neural Sentinel', icon: Cpu },
    { id: 'loop', label: 'Reactive Omni Loop', icon: Radio },
    { id: 'audit', label: 'Model & Parity Audit', icon: FileCheck2 },
  ];

  return (
    <div className="min-h-screen bg-[#090B0F] text-[#E6EDF3]">
      {/* Sticky institutional top bar */}
      <header className="sticky top-0 z-20 border-b border-[#1F2937] bg-[#090B0F]/95 backdrop-blur">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-3">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-[#2DD4BF]/40 bg-[#2DD4BF]/10 font-mono-num text-sm font-bold text-[#2DD4BF]">
              NG
            </div>
            <div>
              <h1 className="text-base font-bold tracking-tight text-white">NeuroGuard Omni</h1>
              <p className="text-[11px] text-[#94A3B8]">
                On-Chain Fixed-Point Neural Risk Sentinel · Reactive Omni
              </p>
            </div>
          </div>

          {/* Live Telemetry Readout */}
          <div className="font-mono-num flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[#94A3B8]">
            <div>
              ETHUSDT{' '}
              <span className="font-semibold text-[#E6EDF3]" data-testid="eth-price">
                {market ? `$${market.priceUsd.toLocaleString()}` : '--'}
              </span>
            </div>
            <div>
              Base Sepolia{' '}
              <span className="font-semibold text-[#2DD4BF]" data-testid="base-block">
                {health?.rpc.baseSepolia.blockNumber
                  ? `#${Number(health.rpc.baseSepolia.blockNumber).toLocaleString()}`
                  : '--'}
              </span>
            </div>
            <div>
              Lasna Omni{' '}
              <span className="font-semibold text-[#2DD4BF]" data-testid="lasna-block">
                {health?.rpc.reactiveLasna.blockNumber
                  ? `#${Number(health.rpc.reactiveLasna.blockNumber).toLocaleString()}`
                  : '--'}
              </span>
            </div>
          </div>
        </div>

        {/* Clean tab bar */}
        <div className="mx-auto max-w-7xl px-4 sm:px-6">
          <nav className="flex gap-1 overflow-x-auto" aria-label="Primary sections">
            {navItems.map((item) => {
              const Icon = item.icon;
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  data-testid={`tab-${item.id}`}
                  onClick={() => setActiveTab(item.id)}
                  className={`inline-flex items-center gap-1.5 whitespace-nowrap border-b-2 px-2.5 py-2.5 text-xs font-medium transition-colors duration-150 sm:gap-2 sm:px-4 ${
                    isActive
                      ? 'border-[#2DD4BF] text-white'
                      : 'border-transparent text-[#94A3B8] hover:text-[#E2E8F0]'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  {item.label}
                </button>
              );
            })}
          </nav>
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
        {activeTab === 'monitor' && (
          <NeuralSentinelTab
            featuresBps={featuresBps}
            setFeaturesBps={setFeaturesBps}
            market={market}
            modeLabel={modeLabel}
            setModeLabel={setModeLabel}
            onSyncLive={handleSyncLive}
          />
        )}
        {activeTab === 'loop' && <ReactiveLoopTab health={health} deployments={deployments} />}
        {activeTab === 'audit' && <ModelAuditTab />}
      </main>
    </div>
  );
}
