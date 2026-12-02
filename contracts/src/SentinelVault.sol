// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import { AbstractCallback } from "@reactive/src/base/AbstractCallback.sol";
import { IPayable } from "@reactive/src/interfaces/IPayable.sol";

/// @title SentinelVault — Autonomous Volatility-Protected LP Vault (Base Sepolia Destination)
/// @notice Inherits official Reactive Omni `AbstractCallback` to authenticate cross-chain callbacks
///         from Base Sepolia Callback Proxy (0x476F44b11F5C942c58f4c8E3d0300E5710743585) and our
///         NeuroGuardReactive contract on Reactive Lasna (5318007).
///         Strictly uses `block.timestamp` (seconds) for all latency & guard timers (Base Sepolia 200ms blocks).
contract SentinelVault is AbstractCallback {
    struct ProtectionRecord {
        bytes32 poolId;
        uint8 regime;
        uint16 targetStableBps;
        uint16 dynamicFeeBps;
        bool toxicGuardActive;
        int256 riskScore;
        uint64 originTimestamp;
        uint64 callbackTimestamp;
        uint64 loopLatencySecs;
        uint256 activeLpUsdE6;
        uint256 safeReserveUsdE6;
    }

    address public immutable owner;
    uint256 public totalVaultValueUsdE6;
    uint256 public activeLpUsdE6;
    uint256 public safeReserveUsdE6;

    uint8 public currentRegime;
    uint16 public currentStableBps;
    uint16 public currentFeeBps;
    bool public toxicGuardActive;
    uint64 public guardExpiresAt;
    uint64 public guardDurationSecs;
    int256 public lastRiskScore;
    uint64 public lastLoopLatencySecs;
    uint256 public totalRebalances;

    ProtectionRecord[] public history;

    event VaultDeposited(address indexed depositor, uint256 amountUsdE6, uint256 newTotalUsdE6);
    event ProtectionApplied(
        bytes32 indexed poolId,
        uint8 indexed regime,
        uint16 targetStableBps,
        uint16 dynamicFeeBps,
        bool toxicGuardActive,
        int256 riskScore,
        uint64 originTimestamp,
        uint64 callbackTimestamp,
        uint64 loopLatencySecs,
        uint256 activeLpUsdE6,
        uint256 safeReserveUsdE6
    );
    event SwapExecuted(address indexed trader, uint256 amountInUsdE6, uint256 feeUsdE6, uint16 appliedFeeBps);

    error OnlyOwner();
    error InvalidAllocation(uint16 stableBps);
    error ToxicFlowGuardActive(uint64 expiresAt);
    error ZeroAmount();

    modifier onlyOwner() {
        if (msg.sender != owner) revert OnlyOwner();
        _;
    }

    /// @param callbackProxy_       Base Sepolia Callback Proxy (0x476F44b11F5C942c58f4c8E3d0300E5710743585)
    /// @param reactiveContract_    Deployed NeuroGuardReactive address on Reactive Lasna (5318007)
    /// @param initialVaultUsdE6_   Initial LP vault capital in 6-decimal USD accounting units
    /// @param guardDurationSecs_   Timestamp duration for toxic-flow circuit breaker (e.g. 120s)
    constructor(
        IPayable callbackProxy_,
        address reactiveContract_,
        uint256 initialVaultUsdE6_,
        uint64 guardDurationSecs_
    ) payable AbstractCallback(callbackProxy_, reactiveContract_) {
        owner = msg.sender;
        guardDurationSecs = guardDurationSecs_;
        currentRegime = 0;
        currentStableBps = 2_000; // 20% safe stable reserve / 80% active LP
        currentFeeBps = 30; // 0.30% normal fee
        totalVaultValueUsdE6 = initialVaultUsdE6_;
        safeReserveUsdE6 = (initialVaultUsdE6_ * currentStableBps) / 10_000;
        activeLpUsdE6 = initialVaultUsdE6_ - safeReserveUsdE6;
    }

    /// @notice Deposit additional simulated LP liquidity into the vault.
    function deposit(uint256 amountUsdE6) external {
        if (amountUsdE6 == 0) revert ZeroAmount();
        totalVaultValueUsdE6 += amountUsdE6;
        uint256 addSafe = (amountUsdE6 * currentStableBps) / 10_000;
        safeReserveUsdE6 += addSafe;
        activeLpUsdE6 += (amountUsdE6 - addSafe);
        emit VaultDeposited(msg.sender, amountUsdE6, totalVaultValueUsdE6);
    }

    /// @notice Autonomous Reactive Omni callback target.
    /// @dev    Double-authenticated by official `onlyServiceProvider` (Base Sepolia Callback Proxy)
    ///         AND `onlyCallbackSender(reactiveSender)` (our exact NeuroGuardReactive address).
    function applyNeuralProtection(
        address reactiveSender,
        bytes32 poolId,
        uint8 newRegime,
        uint16 targetStableBps,
        uint16 dynamicFeeBps,
        bool activateToxicGuard,
        int256 riskScore,
        uint64 originTimestamp
    ) external onlyServiceProvider onlyCallbackSender(reactiveSender) {
        if (targetStableBps > 10_000) revert InvalidAllocation(targetStableBps);

        currentRegime = newRegime;
        currentStableBps = targetStableBps;
        currentFeeBps = dynamicFeeBps;
        lastRiskScore = riskScore;
        toxicGuardActive = activateToxicGuard;

        uint64 nowTs = uint64(block.timestamp);
        if (activateToxicGuard) {
            guardExpiresAt = nowTs + guardDurationSecs;
        } else {
            guardExpiresAt = 0;
        }

        // Rebalance vault accounting atomically into safe stable reserve vs active LP
        safeReserveUsdE6 = (totalVaultValueUsdE6 * targetStableBps) / 10_000;
        activeLpUsdE6 = totalVaultValueUsdE6 - safeReserveUsdE6;

        uint64 latencySecs = nowTs >= originTimestamp ? (nowTs - originTimestamp) : 0;
        lastLoopLatencySecs = latencySecs;
        totalRebalances += 1;

        history.push(
            ProtectionRecord({
                poolId: poolId,
                regime: newRegime,
                targetStableBps: targetStableBps,
                dynamicFeeBps: dynamicFeeBps,
                toxicGuardActive: activateToxicGuard,
                riskScore: riskScore,
                originTimestamp: originTimestamp,
                callbackTimestamp: nowTs,
                loopLatencySecs: latencySecs,
                activeLpUsdE6: activeLpUsdE6,
                safeReserveUsdE6: safeReserveUsdE6
            })
        );

        emit ProtectionApplied(
            poolId,
            newRegime,
            targetStableBps,
            dynamicFeeBps,
            activateToxicGuard,
            riskScore,
            originTimestamp,
            nowTs,
            latencySecs,
            activeLpUsdE6,
            safeReserveUsdE6
        );
    }

    /// @notice Execute a swap against the vault's active LP — blocked during CASCADE_PROTECT toxic guard window
    ///         (checked via `block.timestamp`, never `block.number`), and charged dynamic volatility fee otherwise.
    function swapThroughVault(uint256 amountInUsdE6) external returns (uint256 feeUsdE6) {
        if (amountInUsdE6 == 0) revert ZeroAmount();
        if (toxicGuardActive && uint64(block.timestamp) < guardExpiresAt) {
            revert ToxicFlowGuardActive(guardExpiresAt);
        }
        feeUsdE6 = (amountInUsdE6 * currentFeeBps) / 10_000;
        // Retain dynamic fee inside safe reserve to cushion LP LVR
        safeReserveUsdE6 += feeUsdE6;
        totalVaultValueUsdE6 += feeUsdE6;
        emit SwapExecuted(msg.sender, amountInUsdE6, feeUsdE6, currentFeeBps);
    }

    /// @notice Cover callback proxy gas debt from vault ETH balance.
    function coverDebt() external {
        _coverDebt();
    }

    function historyLength() external view returns (uint256) {
        return history.length;
    }

    function latestRecord() external view returns (ProtectionRecord memory) {
        require(history.length > 0, "NO_HISTORY");
        return history[history.length - 1];
    }
}
