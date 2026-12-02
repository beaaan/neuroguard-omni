import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import cors from 'cors';
import { createPublicClient, http } from 'viem';
import {
  MODEL,
  computeLiveFeaturesFromBars,
  inferFromBps,
  type OhlcvBar,
} from '../src/lib/neuralEngine';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

const PORT = Number(process.env.PORT ?? 8795);

const BASE_SEPOLIA_RPC = process.env.BASE_SEPOLIA_RPC_URL ?? 'https://sepolia.base.org';
const LASNA_RPC = process.env.LASNA_RPC_URL ?? 'https://lasna-rpc.rnk.dev/';
const SYSTEM_CONTRACT = '0x8888888888888888888888888888888888888888' as const;
const CALLBACK_PROXY = '0x476F44b11F5C942c58f4c8E3d0300E5710743585' as const;

const baseClient = createPublicClient({
  transport: http(BASE_SEPOLIA_RPC, { timeout: 8000 }),
});

const lasnaClient = createPublicClient({
  transport: http(LASNA_RPC, { timeout: 8000 }),
});

interface RpcHealthCache {
  fetchedAt: number;
  baseSepolia: {
    reachable: boolean;
    chainId: number;
    blockNumber: string | null;
    timestamp: number | null;
    callbackProxyVerified: boolean;
    rpcMs: number | null;
  };
  reactiveLasna: {
    reachable: boolean;
    chainId: number;
    blockNumber: string | null;
    timestamp: number | null;
    systemContractVerified: boolean;
    rpcMs: number | null;
  };
}

let rpcCache: RpcHealthCache | null = null;
const RPC_TTL_MS = 12_000;

async function fetchRpcHealth(): Promise<RpcHealthCache> {
  if (rpcCache && Date.now() - rpcCache.fetchedAt < RPC_TTL_MS) {
    return rpcCache;
  }

  const probeChain = async (
    client: ReturnType<typeof createPublicClient>,
    expectedChainId: number,
    contractAddr: `0x${string}`
  ) => {
    const t0 = Date.now();
    try {
      const [block, code] = await Promise.all([
        client.getBlock({ blockTag: 'latest' }),
        client.getCode({ address: contractAddr }),
      ]);
      return {
        reachable: true,
        chainId: expectedChainId,
        blockNumber: block.number?.toString() ?? null,
        timestamp: Number(block.timestamp),
        verified: Boolean(code && code !== '0x' && code.length > 4),
        rpcMs: Date.now() - t0,
      };
    } catch {
      return {
        reachable: false,
        chainId: expectedChainId,
        blockNumber: null,
        timestamp: null,
        verified: false,
        rpcMs: null,
      };
    }
  };

  const [baseRes, lasnaRes] = await Promise.all([
    probeChain(baseClient, 84532, CALLBACK_PROXY),
    probeChain(lasnaClient, 5318007, SYSTEM_CONTRACT),
  ]);

  rpcCache = {
    fetchedAt: Date.now(),
    baseSepolia: {
      reachable: baseRes.reachable,
      chainId: baseRes.chainId,
      blockNumber: baseRes.blockNumber,
      timestamp: baseRes.timestamp,
      callbackProxyVerified: baseRes.verified,
      rpcMs: baseRes.rpcMs,
    },
    reactiveLasna: {
      reachable: lasnaRes.reachable,
      chainId: lasnaRes.chainId,
      blockNumber: lasnaRes.blockNumber,
      timestamp: lasnaRes.timestamp,
      systemContractVerified: lasnaRes.verified,
      rpcMs: lasnaRes.rpcMs,
    },
  };
  return rpcCache;
}

interface MarketCache {
  fetchedAt: number;
  source: string;
  symbol: string;
  priceUsd: number;
  change1hPct: number;
  change24hPct: number;
  featuresBps: [number, number, number, number, number, number];
  inference: {
    regime: number;
    regimeName: string;
    logits: string[];
    probabilities: number[];
    riskScore: string;
    policy: ReturnType<typeof inferFromBps>['policy'];
  };
  series24h: Array<{
    timeUtc: string;
    price: number;
    rangeVolBps: number;
    imbalanceBps: number;
  }>;
}

let marketCache: MarketCache | null = null;
const MARKET_TTL_MS = 20_000;

async function fetchLiveMarket(): Promise<MarketCache> {
  if (marketCache && Date.now() - marketCache.fetchedAt < MARKET_TTL_MS) {
    return marketCache;
  }

  const urls = [
    {
      label: 'Binance Futures ETHUSDT 1h (live)',
      url: 'https://fapi.binance.com/fapi/v1/klines?symbol=ETHUSDT&interval=1h&limit=48',
    },
    {
      label: 'Binance Spot ETHUSDT 1h (live)',
      url: 'https://api.binance.com/api/v3/klines?symbol=ETHUSDT&interval=1h&limit=48',
    },
  ];

  let raw: unknown[][] | null = null;
  let source = '';
  for (const endpoint of urls) {
    try {
      const resp = await fetch(endpoint.url, {
        headers: { 'User-Agent': 'NeuroGuardOmni/1.0' },
        signal: AbortSignal.timeout(8000),
      });
      if (resp.ok) {
        const parsed = (await resp.json()) as unknown[][];
        if (Array.isArray(parsed) && parsed.length >= 30) {
          raw = parsed;
          source = endpoint.label;
          break;
        }
      }
    } catch {
      // try next public venue
    }
  }

  if (!raw) {
    throw new Error('Unable to reach live Binance ETHUSDT market feed');
  }

  const bars: OhlcvBar[] = raw.map((row) => ({
    openTime: Number(row[0]),
    open: Number(row[1]),
    high: Number(row[2]),
    low: Number(row[3]),
    close: Number(row[4]),
    volume: Number(row[5]),
    takerBuyVolume: Number(row[9]),
  }));

  const featuresBps = computeLiveFeaturesFromBars(bars);
  const inf = inferFromBps(featuresBps);

  const last = bars[bars.length - 1];
  const prev1h = bars[bars.length - 2];
  const prev24h = bars[bars.length - 25];

  const series24h = bars.slice(-24).map((b) => {
    const d = new Date(b.openTime);
    const hh = String(d.getUTCHours()).padStart(2, '0');
    const rangeVolBps = Math.round(Math.log(Math.max(b.high, 1e-9) / Math.max(b.low, 1e-9)) * 10_000);
    const ratio = b.volume > 0 ? b.takerBuyVolume / b.volume : 0.5;
    const imbalanceBps = Math.round(Math.abs(2 * ratio - 1) * 10_000);
    return {
      timeUtc: `${hh}:00`,
      price: Number(b.close.toFixed(2)),
      rangeVolBps,
      imbalanceBps,
    };
  });

  marketCache = {
    fetchedAt: Date.now(),
    source,
    symbol: 'ETHUSDT',
    priceUsd: Number(last.close.toFixed(2)),
    change1hPct: Number((((last.close - prev1h.close) / prev1h.close) * 100).toFixed(3)),
    change24hPct: Number((((last.close - prev24h.close) / prev24h.close) * 100).toFixed(2)),
    featuresBps,
    inference: {
      regime: inf.regime,
      regimeName: inf.policy.name,
      logits: inf.logits.map((v) => v.toString()),
      probabilities: inf.probabilities,
      riskScore: inf.riskScore.toString(),
      policy: inf.policy,
    },
    series24h,
  };

  return marketCache;
}

function readDeployments() {
  const p = path.join(ROOT_DIR, 'LIVE_DEPLOYMENTS.json');
  return JSON.parse(fs.readFileSync(p, 'utf8'));
}

const app = express();
app.use(cors());
app.use(express.json());

app.get('/api/health', async (_req, res) => {
  const rpc = await fetchRpcHealth();
  res.json({
    status: 'ok',
    service: 'neuroguard-omni',
    timestampUtc: new Date().toISOString(),
    rpc,
    modelVersion: MODEL.report.version,
    parityCount: MODEL.parity_vectors.length,
  });
});

app.get('/api/live-market', async (_req, res) => {
  try {
    const data = await fetchLiveMarket();
    res.json(data);
  } catch (err) {
    res.status(503).json({
      error: err instanceof Error ? err.message : 'Live market feed unavailable',
    });
  }
});

app.get('/api/model', (_req, res) => {
  res.json({
    scale: MODEL.scale,
    featureNames: MODEL.feature_names,
    regimeNames: MODEL.regime_names,
    report: MODEL.report,
    parityVectors: MODEL.parity_vectors,
    parameterCount: 6 * 12 + 12 + 12 * 3 + 3 + 6 + 6,
  });
});

app.get('/api/deployments', async (_req, res) => {
  const deployments = readDeployments();
  const rpc = await fetchRpcHealth();
  res.json({
    ...deployments,
    liveRpc: rpc,
  });
});

const distDir = path.join(ROOT_DIR, 'dist');
if (fs.existsSync(distDir)) {
  app.use(express.static(distDir));
  app.get('/{*splat}', (_req, res) => {
    res.sendFile(path.join(distDir, 'index.html'));
  });
}

app.listen(PORT, '127.0.0.1', () => {
  console.log(`[NeuroGuard Omni API] Listening on http://127.0.0.1:${PORT}`);
});
