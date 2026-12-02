// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

/// @title BasePoolOracle — Timestamp-Normalized AMM Telemetry Origin Contract (Base Sepolia 200ms blocks)
/// @notice Emits structured MarketTelemetry events consumed autonomously by NeuroGuardReactive on Reactive Omni.
///         Strictly uses `block.timestamp` (seconds) rather than `block.number` per Base Sepolia 200ms block rules.
contract BasePoolOracle {
    /// @notice Emitted on every pool swap or telemetry pulse; watched by Reactive Omni SYSTEM subscription.
    /// @param poolId           Pool identifier (e.g. keccak256("ETH-USDC"))
    /// @param absReturnBps     Absolute price move since prior observation (bps, 100 = 1%)
    /// @param ewmaVolBps       Annualized EWMA volatility proxy (1000 = 100% ann vol)
    /// @param poolImbalanceBps Order-flow toxicity / directional imbalance (0..10000 bps)
    /// @param tickVelocityBps  Timestamp-normalized price move velocity (bps per hour equivalent)
    /// @param utilizationBps   Pool utilization / volume surge ratio (0..10000 bps)
    /// @param shockRecencyBps  Exponentially decaying memory of recent >=120 bps shocks (0..10000)
    /// @param originTimestamp  Exact Base Sepolia block.timestamp for end-to-end Omni loop latency measurement
    event MarketTelemetry(
        bytes32 indexed poolId,
        uint256 absReturnBps,
        uint256 ewmaVolBps,
        uint256 poolImbalanceBps,
        uint256 tickVelocityBps,
        uint256 utilizationBps,
        uint256 shockRecencyBps,
        uint64 originTimestamp
    );

    struct PoolSnapshot {
        uint256 lastPriceE8;
        uint256 ewmaVolBps;
        uint256 shockRecencyBps;
        uint64 lastTimestamp;
        uint256 pulseCount;
    }

    address public immutable owner;
    mapping(bytes32 => PoolSnapshot) public pools;

    error OnlyOwner();
    error InvalidPrice();

    modifier onlyOwner() {
        if (msg.sender != owner) revert OnlyOwner();
        _;
    }

    constructor(bytes32 initialPoolId, uint256 initialPriceE8) {
        if (initialPriceE8 == 0) revert InvalidPrice();
        owner = msg.sender;
        pools[initialPoolId] = PoolSnapshot({
            lastPriceE8: initialPriceE8,
            ewmaVolBps: 520, // 52% baseline ETH annualized vol
            shockRecencyBps: 0,
            lastTimestamp: uint64(block.timestamp),
            pulseCount: 0
        });
    }

    /// @notice Records a live or simulated pool swap, updates timestamp-based EWMA state, and emits MarketTelemetry.
    /// @dev    Uses block.timestamp delta (never block.number) for Base Sepolia 200ms block compatibility.
    function recordSwapTelemetry(
        bytes32 poolId,
        uint256 newPriceE8,
        uint256 poolImbalanceBps,
        uint256 utilizationBps
    ) external returns (uint64 originTs) {
        if (newPriceE8 == 0) revert InvalidPrice();

        PoolSnapshot storage snap = pools[poolId];
        originTs = uint64(block.timestamp);

        uint256 absRetBps;
        {
            uint256 prevPrice = snap.lastPriceE8 == 0 ? newPriceE8 : snap.lastPriceE8;
            uint256 diff = newPriceE8 >= prevPrice ? (newPriceE8 - prevPrice) : (prevPrice - newPriceE8);
            absRetBps = (diff * 10_000) / prevPrice;
            if (absRetBps > 2_000) absRetBps = 2_000;
        }

        // Strictly timestamp-based elapsed seconds (min 1s guard against same-timestamp Base 200ms sub-blocks)
        uint256 dt = originTs > snap.lastTimestamp ? uint256(originTs - snap.lastTimestamp) : 1;

        // Exponentially decay shock recency by elapsed seconds (6h = 21600s halflife approximation)
        uint256 decayedShock = snap.shockRecencyBps;
        if (dt >= 21_600) {
            decayedShock = decayedShock / 2;
        } else if (dt > 0 && decayedShock > 0) {
            uint256 decayBps = (dt * 5_000) / 21_600;
            decayedShock = decayBps >= 10_000 ? 0 : (decayedShock * (10_000 - decayBps)) / 10_000;
        }
        if (absRetBps >= 120) {
            uint256 shockBoost = absRetBps * 20;
            if (shockBoost > 5_000) shockBoost = 5_000;
            decayedShock += shockBoost;
            if (decayedShock > 10_000) decayedShock = 10_000;
        }

        // Update annualized EWMA volatility proxy (bounded 100..3000)
        uint256 newVol;
        {
            uint256 instVolBps = absRetBps * 12;
            if (instVolBps > 3_000) instVolBps = 3_000;
            uint256 prevVol = snap.ewmaVolBps == 0 ? 520 : snap.ewmaVolBps;
            newVol = (prevVol * 85 + instVolBps * 15) / 100;
            if (newVol < 150) newVol = 150;
            if (newVol > 3_000) newVol = 3_000;
        }

        // Timestamp-normalized tick velocity (bps per hour equivalent, clamped 0..2000)
        uint256 tickVelBps = (absRetBps * 3_600) / (dt < 60 ? 60 : dt);
        if (tickVelBps > 2_000) tickVelBps = 2_000;

        if (poolImbalanceBps > 10_000) poolImbalanceBps = 10_000;
        if (utilizationBps > 10_000) utilizationBps = 10_000;

        snap.lastPriceE8 = newPriceE8;
        snap.ewmaVolBps = newVol;
        snap.shockRecencyBps = decayedShock;
        snap.lastTimestamp = originTs;
        snap.pulseCount += 1;

        emit MarketTelemetry(
            poolId,
            absRetBps,
            newVol,
            poolImbalanceBps,
            tickVelBps,
            utilizationBps,
            decayedShock,
            originTs
        );
    }

    /// @notice Direct telemetry emission for deterministic stress-test scenarios and parity verification.
    function emitDirectTelemetry(
        bytes32 poolId,
        uint256 absReturnBps,
        uint256 ewmaVolBps,
        uint256 poolImbalanceBps,
        uint256 tickVelocityBps,
        uint256 utilizationBps,
        uint256 shockRecencyBps
    ) external returns (uint64 originTs) {
        uint64 nowTs = uint64(block.timestamp);
        PoolSnapshot storage snap = pools[poolId];
        snap.ewmaVolBps = ewmaVolBps;
        snap.shockRecencyBps = shockRecencyBps;
        snap.lastTimestamp = nowTs;
        snap.pulseCount += 1;

        emit MarketTelemetry(
            poolId,
            absReturnBps,
            ewmaVolBps,
            poolImbalanceBps,
            tickVelocityBps,
            utilizationBps,
            shockRecencyBps,
            nowTs
        );
        return nowTs;
    }
}
