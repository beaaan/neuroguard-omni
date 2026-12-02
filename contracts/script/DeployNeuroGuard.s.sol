// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import { Script, console2 } from "forge-std/Script.sol";
import { IPayable } from "@reactive/src/interfaces/IPayable.sol";
import { BasePoolOracle } from "../src/BasePoolOracle.sol";
import { NeuroGuardReactive } from "../src/NeuroGuardReactive.sol";
import { SentinelVault } from "../src/SentinelVault.sol";

/// @notice Step 1 (Base Sepolia 84532): Deploy BasePoolOracle origin contract.
contract DeployOrigin is Script {
    bytes32 internal constant ETH_USDC_POOL = keccak256("ETH-USDC-BASE");

    function run() external {
        uint256 pk = vm.envUint("DEPLOYER_PRIVATE_KEY");
        vm.startBroadcast(pk);
        BasePoolOracle oracle = new BasePoolOracle(ETH_USDC_POOL, 1_700e8);
        vm.stopBroadcast();
        console2.log("BASE_POOL_ORACLE=", address(oracle));
    }
}

/// @notice Step 2 (Reactive Lasna 5318007): Deploy NeuroGuardReactive subscribed to BasePoolOracle.
contract DeployReactive is Script {
    uint256 internal constant BASE_SEPOLIA_CHAIN_ID = 84532;

    function run() external {
        uint256 pk = vm.envUint("DEPLOYER_PRIVATE_KEY");
        address oracleAddr = vm.envAddress("BASE_POOL_ORACLE");
        vm.startBroadcast(pk);
        NeuroGuardReactive reactive = new NeuroGuardReactive{ value: 0.2 ether }(
            BASE_SEPOLIA_CHAIN_ID,
            oracleAddr,
            BASE_SEPOLIA_CHAIN_ID,
            address(0),
            60
        );
        vm.stopBroadcast();
        console2.log("NEUROGUARD_REACTIVE=", address(reactive));
    }
}

/// @notice Step 3 (Base Sepolia 84532): Deploy SentinelVault authenticated to Base Callback Proxy + Reactive addr.
contract DeployVault is Script {
    address internal constant BASE_CALLBACK_PROXY = 0x476F44b11F5C942c58f4c8E3d0300E5710743585;

    function run() external {
        uint256 pk = vm.envUint("DEPLOYER_PRIVATE_KEY");
        address reactiveAddr = vm.envAddress("NEUROGUARD_REACTIVE");
        vm.startBroadcast(pk);
        SentinelVault vault = new SentinelVault{ value: 0.01 ether }(
            IPayable(payable(BASE_CALLBACK_PROXY)),
            reactiveAddr,
            1_000_000e6,
            120
        );
        vm.stopBroadcast();
        console2.log("SENTINEL_VAULT=", address(vault));
    }
}

/// @notice Step 4 (Reactive Lasna 5318007): Bind deployed SentinelVault to NeuroGuardReactive.
contract BindVault is Script {
    function run() external {
        uint256 pk = vm.envUint("DEPLOYER_PRIVATE_KEY");
        address payable reactiveAddr = payable(vm.envAddress("NEUROGUARD_REACTIVE"));
        address vaultAddr = vm.envAddress("SENTINEL_VAULT");
        vm.startBroadcast(pk);
        NeuroGuardReactive(reactiveAddr).bindDestinationVault(vaultAddr);
        vm.stopBroadcast();
        console2.log("BOUND_VAULT=", vaultAddr);
    }
}

/// @notice Step 5 (Base Sepolia 84532): Trigger live cascade shock telemetry to prove full Origin->Reactive->Callback loop!
contract TriggerShockLoop is Script {
    bytes32 internal constant ETH_USDC_POOL = keccak256("ETH-USDC-BASE");

    function run() external {
        uint256 pk = vm.envUint("DEPLOYER_PRIVATE_KEY");
        address oracleAddr = vm.envAddress("BASE_POOL_ORACLE");
        vm.startBroadcast(pk);
        BasePoolOracle(oracleAddr).emitDirectTelemetry(ETH_USDC_POOL, 420, 1550, 8600, 1250, 9400, 8200);
        vm.stopBroadcast();
        console2.log("SHOCK_EMITTED_AT=", block.timestamp);
    }
}
