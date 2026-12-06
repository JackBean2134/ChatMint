// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {Script, console2} from "forge-std/Script.sol";
import {ChatMintNFT} from "../src/ChatMintNFT.sol";

contract DeployChatMintScript is Script {
    function run() external returns (ChatMintNFT deployed) {
        string memory name_ = vm.envOr("NFT_NAME", string("ChatMint"));
        string memory symbol_ = vm.envOr("NFT_SYMBOL", string("CMINT"));
        uint256 maxSupply_ = vm.envOr("MAX_SUPPLY", uint256(1000));
        uint256 mintPrice_ = vm.envOr("MINT_PRICE_WEI", uint256(0.001 ether));
        uint256 maxPerWallet_ = vm.envOr("MAX_PER_WALLET", uint256(5));
        uint256 freeMintPerWallet_ = vm.envOr("FREE_MINT_PER_WALLET", uint256(1));

        vm.startBroadcast();
        address deployer = msg.sender;
        address treasury_ = vm.envOr("TREASURY_ADDRESS", deployer);
        address initialOwner_ = vm.envOr("INITIAL_OWNER", deployer);

        deployed = new ChatMintNFT(
            name_, symbol_, maxSupply_, mintPrice_, maxPerWallet_, freeMintPerWallet_, treasury_, initialOwner_
        );
        vm.stopBroadcast();

        console2.log("ChatMintNFT deployed at:", address(deployed));
    }
}
