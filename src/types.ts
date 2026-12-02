import type { VaultPolicy } from './lib/neuralEngine';

export interface HealthResponse {
  status: string;
  service: string;
  timestampUtc: string;
  modelVersion: string;
  parityCount: number;
  rpc: {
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
  };
}

export interface LiveMarketResponse {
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
    policy: VaultPolicy;
  };
  series24h: Array<{
    timeUtc: string;
    price: number;
    rangeVolBps: number;
    imbalanceBps: number;
  }>;
}

export interface DeploymentsResponse {
  network: {
    originChain: {
      name: string;
      chainId: number;
      rpcUrl: string;
      explorerUrl: string;
      callbackProxy: string;
      lReactFaucetBridge: string;
      blockTimeMs: number;
    };
    reactiveChain: {
      name: string;
      chainId: number;
      rpcUrl: string;
      explorerUrl: string;
      systemContract: string;
      blockTimeMs: number;
    };
    optionalDestinationChain: {
      name: string;
      chainId: number;
      rpcUrl: string;
      callbackProxy: string;
    };
  };
  deploymentStatus: string;
  contracts: {
    basePoolOracle: string | null;
    neuroGuardReactive: string | null;
    sentinelVault: string | null;
  };
  transactions: {
    originShockTx: string | null;
    reactiveInferenceTx: string | null;
    destinationCallbackTx: string | null;
  };
  foundryVerification: {
    compiler: string;
    reactiveLibOmni: string;
    testsPassed: number;
    testsTotal: number;
    parityVectorsMatched: string;
  };
  liveRpc?: HealthResponse['rpc'];
}
