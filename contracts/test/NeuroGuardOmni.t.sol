// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import { Test, console2 } from "forge-std/Test.sol";
import { ISystemContract } from "@reactive/src/interfaces/ISystemContract.sol";
import { IReactive } from "@reactive/src/interfaces/IReactive.sol";
import { IPayable } from "@reactive/src/interfaces/IPayable.sol";
import { AbstractPayer } from "@reactive/src/base/AbstractPayer.sol";
import { AbstractCallback } from "@reactive/src/base/AbstractCallback.sol";
import { BasePoolOracle } from "../src/BasePoolOracle.sol";
import { NeuroGuardReactive } from "../src/NeuroGuardReactive.sol";
import { SentinelVault } from "../src/SentinelVault.sol";
import { NeuralWeights } from "../src/NeuralWeights.sol";
import { ParityFixtures } from "./ParityFixtures.sol";

/// @notice Local mock of Reactive Omni SYSTEM (0x8888...8888) capturing native V_1_0 callbacks & subscriptions.
contract MockOmniSystem is ISystemContract {
    struct SubRecord {
        address subscriber;
        uint256 chainId;
        address target;
        uint256 topic0;
    }

    SubRecord[] public subscriptions;
    CallbackConfiguration_V_1_0[] public callbacks;
    address[] public callbackSenders;

    receive() external payable {}

    function debt(address) external pure returns (uint256) {
        return 0;
    }

    function subscribe(
        uint256 chainId_,
        address contract_,
        uint256 topic0_,
        uint256,
        uint256,
        uint256
    ) external {
        subscriptions.push(SubRecord(msg.sender, chainId_, contract_, topic0_));
    }

    function unsubscribe(uint256, address, uint256, uint256, uint256, uint256) external {}

    function requestCallback(CallbackVersion, bytes memory config_) external {
        CallbackConfiguration_V_1_0 memory cfg = abi.decode(config_, (CallbackConfiguration_V_1_0));
        callbacks.push(cfg);
        callbackSenders.push(msg.sender);
    }

    function requestCallbackV_1_0(CallbackConfiguration_V_1_0 memory config_) external {
        callbacks.push(config_);
        callbackSenders.push(msg.sender);
    }

    function subscriptionCount() external view returns (uint256) {
        return subscriptions.length;
    }

    function callbackCount() external view returns (uint256) {
        return callbacks.length;
    }

    function latestCallback() external view returns (CallbackConfiguration_V_1_0 memory cfg, address sender) {
        uint256 idx = callbacks.length - 1;
        return (callbacks[idx], callbackSenders[idx]);
    }
}

/// @notice Local mock of Base Sepolia Callback Proxy (0x476F44b11F5C942c58f4c8E3d0300E5710743585).
///         Injects the authenticated reactive sender into the first ABI address slot, matching production Omni relay!
contract MockCallbackProxy is IPayable {
    receive() external payable {}

    function debt(address) external pure returns (uint256) {
        return 0;
    }

    function deliverCallback(address recipient, address reactiveSender, bytes memory payload) external {
        // Production Reactive Callback Proxy replaces the first 32-byte argument (bytes 4..36) with reactiveSender
        require(payload.length >= 36, "SHORT_PAYLOAD");
        bytes memory patched = new bytes(payload.length);
        for (uint256 i = 0; i < payload.length; ++i) {
            patched[i] = payload[i];
        }
        bytes32 senderWord = bytes32(uint256(uint160(reactiveSender)));
        for (uint256 i = 0; i < 32; ++i) {
            patched[4 + i] = senderWord[i];
        }
        (bool ok, bytes memory ret) = recipient.call(patched);
        if (!ok) {
            assembly {
                revert(add(ret, 32), mload(ret))
            }
        }
    }
}

contract NeuroGuardOmniTest is Test {
    address internal constant SYSTEM_ADDR = 0x8888888888888888888888888888888888888888;
    address internal constant BASE_CALLBACK_PROXY = 0x476F44b11F5C942c58f4c8E3d0300E5710743585;
    uint256 internal constant BASE_SEPOLIA_CHAIN_ID = 84532;
    bytes32 internal constant ETH_USDC_POOL = keccak256("ETH-USDC-BASE");

    MockOmniSystem internal mockSystem;
    MockCallbackProxy internal mockProxy;
    BasePoolOracle internal oracle;
    NeuroGuardReactive internal reactive;
    SentinelVault internal vault;

    function setUp() public {
        vm.warp(1_796_200_000);

        // Etch mock Reactive Omni SYSTEM at 0x8888...8888 and Base Sepolia Callback Proxy at 0x476F...3585
        MockOmniSystem sysImpl = new MockOmniSystem();
        vm.etch(SYSTEM_ADDR, address(sysImpl).code);
        mockSystem = MockOmniSystem(payable(SYSTEM_ADDR));

        MockCallbackProxy proxyImpl = new MockCallbackProxy();
        vm.etch(BASE_CALLBACK_PROXY, address(proxyImpl).code);
        mockProxy = MockCallbackProxy(payable(BASE_CALLBACK_PROXY));

        // 1. Deploy Origin Oracle on Base Sepolia ($1,700 ETH)
        oracle = new BasePoolOracle(ETH_USDC_POOL, 1_700e8);

        // 2. Deploy Reactive Omni neural contract on Lasna (subscribes to BasePoolOracle via SYSTEM)
        reactive = new NeuroGuardReactive(
            BASE_SEPOLIA_CHAIN_ID,
            address(oracle),
            BASE_SEPOLIA_CHAIN_ID,
            address(0),
            60 // 60s timestamp cooldown for de-escalations
        );

        // 3. Deploy Destination SentinelVault on Base Sepolia authenticated against Callback Proxy + Reactive addr
        vault = new SentinelVault(
            IPayable(payable(BASE_CALLBACK_PROXY)),
            address(reactive),
            1_000_000e6, // $1,000,000 simulated LP TVL
            120 // 120s timestamp toxic-flow guard
        );

        // 4. Bind destination vault on Reactive contract
        reactive.bindDestinationVault(address(vault));
    }

    function test_SubscriptionRegisteredOnOmniSystem() public view {
        assertEq(mockSystem.subscriptionCount(), 1, "must register 1 Omni subscription");
        (address sub, uint256 cid, address target, uint256 topic0) = mockSystem.subscriptions(0);
        assertEq(sub, address(reactive));
        assertEq(cid, BASE_SEPOLIA_CHAIN_ID);
        assertEq(target, address(oracle));
        assertEq(topic0, reactive.MARKET_TELEMETRY_TOPIC0());
    }

    /// @notice Proves BIT-EXACT (0 ULP error) integer parity between PyTorch fixed-point reference & Solidity EVM!
    function test_BitExactPyTorchSolidityParity() public view {
        ParityFixtures.ParityVector[10] memory fixtures = ParityFixtures.getFixtures();
        for (uint256 i = 0; i < 10; ++i) {
            (uint8 reg, int256[3] memory logits, int256 risk) = reactive.previewInference(fixtures[i].xInt);
            assertEq(reg, fixtures[i].expectedRegime, "regime mismatch");
            assertEq(logits[0], fixtures[i].expectedLogits[0], "logit[0] mismatch");
            assertEq(logits[1], fixtures[i].expectedLogits[1], "logit[1] mismatch");
            assertEq(logits[2], fixtures[i].expectedLogits[2], "logit[2] mismatch");
            assertEq(risk, fixtures[i].expectedRiskScore, "riskScore mismatch");
        }
    }

    /// @notice Tests the COMPLETE autonomous loop: Base Sepolia Shock -> Reactive Omni Neural Inference -> Base Sepolia Vault Rebalance!
    function test_EndToEndCascadeProtectionLoopAndLatency() public {
        uint64 originTs = uint64(block.timestamp);

        // Emit severe cascade shock telemetry on Base Sepolia (3.8% 1h drop, 145% vol, 82% imbalance, high shock recency)
        oracle.emitDirectTelemetry(ETH_USDC_POOL, 380, 1450, 8200, 1100, 9200, 7500);

        bytes memory logData = abi.encode(
            uint256(380),
            uint256(1450),
            uint256(8200),
            uint256(1100),
            uint256(9200),
            uint256(7500),
            originTs
        );

        IReactive.LogRecord memory rec = IReactive.LogRecord({
            chainId: BASE_SEPOLIA_CHAIN_ID,
            contractAddress: address(oracle),
            topic0: reactive.MARKET_TELEMETRY_TOPIC0(),
            topic1: uint256(ETH_USDC_POOL),
            topic2: 0,
            topic3: 0,
            data: logData,
            blockNumber: block.number,
            opCode: 3,
            blockHash: 0,
            txHash: 0,
            logIndex: 0
        });

        // Measure pure on-chain 6->12->3 neural inference gas (zero mock storage overhead)
        int256[6] memory sampleShock = [
            int256(380) * 1_000_000,
            int256(1450) * 1_000_000,
            int256(8200) * 1_000_000,
            int256(1100) * 1_000_000,
            int256(9200) * 1_000_000,
            int256(7500) * 1_000_000
        ];
        uint256 infGasBefore = gasleft();
        reactive.previewInference(sampleShock);
        uint256 infGasUsed = infGasBefore - gasleft();
        console2.log("Pure on-chain 6->12->3 neural inference gas:", infGasUsed);
        assertLt(infGasUsed, 100_000, "pure neural inference must stay <100k gas");

        // Simulate 1s Reactive Omni CometBFT block time
        vm.warp(originTs + 1);
        uint256 gasBefore = gasleft();
        vm.prank(SYSTEM_ADDR);
        reactive.react(rec);
        uint256 reactGasUsed = gasBefore - gasleft();
        console2.log("End-to-end react() gas (incl. MockOmniSystem storage):", reactGasUsed);
        assertLt(reactGasUsed, 600_000, "react() incl. mock SYSTEM storage must stay <600k gas");

        assertEq(reactive.inferenceCount(), 1);
        assertEq(reactive.callbacksDispatched(), 1);
        assertGe(reactive.currentRegime(), 1, "shock must trigger CAUTION or CASCADE_PROTECT");

        (ISystemContract.CallbackConfiguration_V_1_0 memory cb, address cbSender) = mockSystem.latestCallback();
        assertEq(cb.chainId, BASE_SEPOLIA_CHAIN_ID);
        assertEq(cb.recipient, address(vault));
        assertEq(cbSender, address(reactive));

        // Simulate 1s callback relay to Base Sepolia (total loop latency = 2s vs ~7s+ legacy RVM)
        vm.warp(originTs + 2);
        mockProxy.deliverCallback(cb.recipient, cbSender, cb.payload);

        assertEq(vault.totalRebalances(), 1);
        assertEq(vault.lastLoopLatencySecs(), 2);
        assertGe(vault.currentStableBps(), 5_500, "vault must de-risk into safe reserve");
        assertGe(vault.currentFeeBps(), 80, "dynamic fee must widen");

        // If CASCADE_PROTECT (regime 2), toxic swap must be blocked until timestamp expires
        if (vault.currentRegime() == 2) {
            assertEq(vault.currentStableBps(), 9_000);
            assertEq(vault.currentFeeBps(), 250);
            vm.expectRevert(abi.encodeWithSelector(SentinelVault.ToxicFlowGuardActive.selector, vault.guardExpiresAt()));
            vault.swapThroughVault(10_000e6);

            // Advance wall-clock timestamp past 120s guard (never block.number!)
            vm.warp(block.timestamp + 121);
            uint256 fee = vault.swapThroughVault(10_000e6);
            assertEq(fee, 250e6, "2.5% dynamic fee applied post-guard");
        }
    }

    function test_SecurityGuardsRejectUnauthorizedCallers() public {
        IReactive.LogRecord memory emptyRec;
        emptyRec.topic0 = reactive.MARKET_TELEMETRY_TOPIC0();

        // Direct non-SYSTEM call to react() must revert
        vm.expectRevert(abi.encodeWithSelector(AbstractPayer.NotAuthorized.selector, address(this), SYSTEM_ADDR));
        reactive.react(emptyRec);

        // Direct non-CallbackProxy call to applyNeuralProtection() must revert
        vm.expectRevert(abi.encodeWithSelector(AbstractPayer.NotAuthorized.selector, address(this), BASE_CALLBACK_PROXY));
        vault.applyNeuralProtection(address(reactive), ETH_USDC_POOL, 2, 9000, 250, true, 1e6, uint64(block.timestamp));

        // Spoofed reactiveSender from CallbackProxy must revert with CallbackNotAuthorized
        vm.prank(BASE_CALLBACK_PROXY);
        vm.expectRevert(
            abi.encodeWithSelector(AbstractCallback.CallbackNotAuthorized.selector, address(0xBEEF), address(reactive))
        );
        vault.applyNeuralProtection(address(0xBEEF), ETH_USDC_POOL, 2, 9000, 250, true, 1e6, uint64(block.timestamp));
    }

    function test_TimestampCooldownAndDeEscalationRecovery() public {
        uint64 t0 = uint64(block.timestamp);
        // Trigger shock -> escalates immediately
        bytes memory shockData = abi.encode(uint256(420), uint256(1600), uint256(8800), uint256(1400), uint256(9500), uint256(8500), t0);
        IReactive.LogRecord memory rec;
        rec.topic0 = reactive.MARKET_TELEMETRY_TOPIC0();
        rec.topic1 = uint256(ETH_USDC_POOL);
        rec.data = shockData;

        vm.prank(SYSTEM_ADDR);
        reactive.react(rec);
        assertEq(reactive.callbacksDispatched(), 1);
        uint8 shockRegime = reactive.currentRegime();
        assertGt(shockRegime, 0);

        // Calm event only 10 seconds later -> suppressed by 60s timestamp cooldown!
        vm.warp(t0 + 10);
        rec.data = abi.encode(uint256(8), uint256(240), uint256(400), uint256(12), uint256(1200), uint256(0), uint64(block.timestamp));
        vm.prank(SYSTEM_ADDR);
        reactive.react(rec);
        assertEq(reactive.callbacksDispatched(), 1, "cooldown must suppress premature de-escalation");

        // Calm event after 65 seconds -> timestamp cooldown elapsed -> de-escalates back to NORMAL!
        vm.warp(t0 + 65);
        rec.data = abi.encode(uint256(8), uint256(240), uint256(400), uint256(12), uint256(1200), uint256(0), uint64(block.timestamp));
        vm.prank(SYSTEM_ADDR);
        reactive.react(rec);
        assertEq(reactive.callbacksDispatched(), 2, "must dispatch de-escalation after timestamp cooldown");
        assertEq(reactive.currentRegime(), 0, "must return to NORMAL regime");
    }

    function test_BasePoolOracleTimestampTelemetry() public {
        uint64 ts1 = oracle.recordSwapTelemetry(ETH_USDC_POOL, 1_615e8, 7200, 8100); // -5% drop
        assertEq(ts1, uint64(block.timestamp));
        (uint256 lastP, uint256 vol, uint256 shock, uint64 lastTs, uint256 count) = oracle.pools(ETH_USDC_POOL);
        assertEq(lastP, 1_615e8);
        assertGt(vol, 520);
        assertGt(shock, 0);
        assertEq(lastTs, ts1);
        assertEq(count, 1);
    }

    function test_HotReloadCustomModelParams() public {
        assertFalse(reactive.usingCustomModel(), "should start on gas-optimized bytecode weights");
        NeuralWeights.ModelParams memory custom = NeuralWeights.defaultParams();

        // Non-owner cannot overwrite model weights
        vm.prank(address(0xBEEF));
        vm.expectRevert(NeuroGuardReactive.OnlyOwner.selector);
        reactive.updateModelParams(custom);

        // Owner can hot-reload updated quantized weights and keep 0-ULP parity
        reactive.updateModelParams(custom);
        assertTrue(reactive.usingCustomModel(), "must switch to storage params after hot-reload");

        ParityFixtures.ParityVector[10] memory fixtures = ParityFixtures.getFixtures();
        (uint8 reg, int256[3] memory logits, int256 risk) = reactive.previewInference(fixtures[0].xInt);
        assertEq(reg, fixtures[0].expectedRegime);
        assertEq(logits[0], fixtures[0].expectedLogits[0]);
        assertEq(risk, fixtures[0].expectedRiskScore);
    }
}
