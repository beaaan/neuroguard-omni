#!/usr/bin/env bash
set -euo pipefail

# NeuroGuard Omni — One-Command Live Testnet Deployment & Autonomous Callback Verification
# Deploys BasePoolOracle (Base Sepolia 84532) -> NeuroGuardReactive (Reactive Lasna Omni 5318007)
# -> SentinelVault (Base Sepolia 84532), binds vault, and triggers a real end-to-end shock loop!

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
CONTRACTS_DIR="$ROOT_DIR/contracts"
export PATH="$HOME/.foundry/bin:$PATH"

if [[ -f "$ROOT_DIR/.env" ]]; then
  set -a
  source "$ROOT_DIR/.env"
  set +a
fi

if [[ -z "${DEPLOYER_PRIVATE_KEY:-}" ]]; then
  echo "ERROR: Set DEPLOYER_PRIVATE_KEY in .env or environment before running."
  exit 1
fi

BASE_RPC="${BASE_SEPOLIA_RPC_URL:-https://sepolia.base.org}"
LASNA_RPC="${LASNA_RPC_URL:-https://lasna-rpc.rnk.dev/}"
FAUCET_BRIDGE="0x2afaFD298b23b62760711756088F75B7409f5967"

DEPLOYER_ADDR="$(cast wallet address --private-key "$DEPLOYER_PRIVATE_KEY")"
echo "[NeuroGuard Omni] Deployer: $DEPLOYER_ADDR"

BASE_BAL_WEI="$(cast balance "$DEPLOYER_ADDR" --rpc-url "$BASE_RPC")"
LASNA_BAL_WEI="$(cast balance "$DEPLOYER_ADDR" --rpc-url "$LASNA_RPC")"
echo "[NeuroGuard Omni] Base Sepolia ETH (wei): $BASE_BAL_WEI"
echo "[NeuroGuard Omni] Reactive Lasna lREACT (wei): $LASNA_BAL_WEI"

# Bridge 0.05 Base Sepolia ETH -> 5 lREACT if Lasna balance < 2 lREACT
MIN_LREACT="2000000000000000000"
if python3 -c "import sys; sys.exit(0 if int('$LASNA_BAL_WEI') < int('$MIN_LREACT') else 1)"; then
  echo "[NeuroGuard Omni] Bridging 0.05 Base Sepolia ETH -> 5 lREACT via $FAUCET_BRIDGE..."
  cast send "$FAUCET_BRIDGE" "request(address)" "$DEPLOYER_ADDR" \
    --value 0.05ether \
    --rpc-url "$BASE_RPC" \
    --private-key "$DEPLOYER_PRIVATE_KEY"
  echo "[NeuroGuard Omni] Waiting 15s for lREACT bridge settlement on Lasna..."
  sleep 15
fi

cd "$CONTRACTS_DIR"

echo "[1/5] Deploying BasePoolOracle on Base Sepolia (84532)..."
OUT1="$(forge script script/DeployNeuroGuard.s.sol:DeployOrigin --rpc-url "$BASE_RPC" --broadcast 2>&1)"
echo "$OUT1"
ORIGIN_ORACLE="$(echo "$OUT1" | grep -oE 'BasePoolOracle deployed on Base Sepolia: 0x[a-fA-F0-9]{40}' | awk '{print $NF}' | tail -n1)"
export ORIGIN_ORACLE
echo "  -> ORIGIN_ORACLE=$ORIGIN_ORACLE"

echo "[2/5] Deploying NeuroGuardReactive on Reactive Lasna Omni (5318007)..."
OUT2="$(forge script script/DeployNeuroGuard.s.sol:DeployReactive --rpc-url "$LASNA_RPC" --broadcast 2>&1)"
echo "$OUT2"
REACTIVE_CONTRACT="$(echo "$OUT2" | grep -oE 'NeuroGuardReactive deployed on Lasna Omni: 0x[a-fA-F0-9]{40}' | awk '{print $NF}' | tail -n1)"
export REACTIVE_CONTRACT
echo "  -> REACTIVE_CONTRACT=$REACTIVE_CONTRACT"

echo "[3/5] Deploying SentinelVault on Base Sepolia (84532)..."
OUT3="$(forge script script/DeployNeuroGuard.s.sol:DeployVault --rpc-url "$BASE_RPC" --broadcast 2>&1)"
echo "$OUT3"
DESTINATION_VAULT="$(echo "$OUT3" | grep -oE 'SentinelVault deployed on Base Sepolia: 0x[a-fA-F0-9]{40}' | awk '{print $NF}' | tail -n1)"
export DESTINATION_VAULT
echo "  -> DESTINATION_VAULT=$DESTINATION_VAULT"

echo "[4/5] Binding SentinelVault on NeuroGuardReactive (Lasna Omni)..."
forge script script/DeployNeuroGuard.s.sol:BindVault --rpc-url "$LASNA_RPC" --broadcast

echo "[5/5] Triggering real live Base Sepolia cascade shock telemetry..."
OUT5="$(forge script script/DeployNeuroGuard.s.sol:TriggerShockLoop --rpc-url "$BASE_RPC" --broadcast 2>&1)"
echo "$OUT5"
SHOCK_TX="$(echo "$OUT5" | grep -oE '0x[a-fA-F0-9]{64}' | head -n1 || true)"

python3 - <<PY
import json, pathlib
p = pathlib.Path("$ROOT_DIR/LIVE_DEPLOYMENTS.json")
data = json.loads(p.read_text())
data["deploymentStatus"] = "live_on_testnet"
data["contracts"]["basePoolOracle"] = "$ORIGIN_ORACLE"
data["contracts"]["neuroGuardReactive"] = "$REACTIVE_CONTRACT"
data["contracts"]["sentinelVault"] = "$DESTINATION_VAULT"
data["transactions"]["originShockTx"] = "$SHOCK_TX" or None
p.write_text(json.dumps(data, indent=2) + "\n")
print("[NeuroGuard Omni] Updated LIVE_DEPLOYMENTS.json successfully!")
PY

echo "[NeuroGuard Omni] Checking SentinelVault state after 10s Omni callback window..."
sleep 10
cast call "$DESTINATION_VAULT" "totalRebalances()(uint256)" --rpc-url "$BASE_RPC"
cast call "$DESTINATION_VAULT" "currentRegime()(uint8)" --rpc-url "$BASE_RPC"
cast call "$DESTINATION_VAULT" "lastLoopLatencySecs()(uint64)" --rpc-url "$BASE_RPC"
echo "[NeuroGuard Omni] DONE! Check Lasna Reactscan: https://lasna.reactscan.net/address/$REACTIVE_CONTRACT"
