// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {Test} from "forge-std/Test.sol";
import {IERC721Receiver} from "@openzeppelin/contracts/token/ERC721/IERC721Receiver.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";
import {ChatMintNFT} from "../src/ChatMintNFT.sol";

contract ReentrantMinter is IERC721Receiver {
    ChatMintNFT public immutable nft;
    bool public attackSucceeded;

    constructor(ChatMintNFT nft_) {
        nft = nft_;
    }

    function attack(string calldata uri) external payable {
        nft.mint{value: msg.value}(uri);
    }

    function onERC721Received(address, address, uint256, bytes calldata) external override returns (bytes4) {
        try nft.mint("ipfs://reentrant-uri") returns (uint256) {
            attackSucceeded = true;
        } catch {}
        return IERC721Receiver.onERC721Received.selector;
    }
}

contract RejectingTreasury {
    receive() external payable {
        revert("nope");
    }
}

contract ChatMintNFTTest is Test {
    ChatMintNFT public nft;

    address public owner = makeAddr("owner");
    address public treasury = makeAddr("treasury");
    address public alice = makeAddr("alice");
    address public bob = makeAddr("bob");

    uint256 public constant MAX_SUPPLY = 1000;
    uint256 public constant MINT_PRICE = 0.001 ether;
    uint256 public constant MAX_PER_WALLET = 5;
    uint256 public constant FREE_MINT_PER_WALLET = 1;

    function setUp() public {
        nft = new ChatMintNFT(
            "ChatMint", "CMINT", MAX_SUPPLY, MINT_PRICE, MAX_PER_WALLET, FREE_MINT_PER_WALLET, treasury, owner
        );
        vm.deal(alice, 10 ether);
        vm.deal(bob, 10 ether);
    }

    function test_InitialState() public view {
        assertEq(nft.name(), "ChatMint");
        assertEq(nft.symbol(), "CMINT");
        assertEq(nft.MAX_SUPPLY(), MAX_SUPPLY);
        assertEq(nft.mintPrice(), MINT_PRICE);
        assertEq(nft.maxPerWallet(), MAX_PER_WALLET);
        assertEq(nft.freeMintPerWallet(), FREE_MINT_PER_WALLET);
        assertEq(nft.treasury(), treasury);
        assertEq(nft.owner(), owner);
        assertEq(nft.totalSupply(), 0);
        assertEq(nft.mintCostFor(alice), 0);
        assertEq(nft.remainingMints(alice), MAX_PER_WALLET);
    }

    function test_ConstructorValidation() public {
        vm.expectRevert(ChatMintNFT.InvalidMaxSupply.selector);
        new ChatMintNFT("ChatMint", "CMINT", 0, MINT_PRICE, MAX_PER_WALLET, FREE_MINT_PER_WALLET, treasury, owner);

        vm.expectRevert(ChatMintNFT.InvalidMaxPerWallet.selector);
        new ChatMintNFT("ChatMint", "CMINT", MAX_SUPPLY, MINT_PRICE, 0, 0, treasury, owner);

        vm.expectRevert(ChatMintNFT.InvalidFreeMintLimit.selector);
        new ChatMintNFT("ChatMint", "CMINT", MAX_SUPPLY, MINT_PRICE, 2, 3, treasury, owner);

        vm.expectRevert(ChatMintNFT.ZeroAddressTreasury.selector);
        new ChatMintNFT(
            "ChatMint", "CMINT", MAX_SUPPLY, MINT_PRICE, MAX_PER_WALLET, FREE_MINT_PER_WALLET, address(0), owner
        );
    }

    function test_FreeFirstMintAndPaidSubsequentMints() public {
        vm.prank(alice);
        uint256 firstId = nft.mint("ipfs://cid-1");
        assertEq(firstId, 1);
        assertEq(nft.ownerOf(1), alice);
        assertEq(nft.tokenURI(1), "ipfs://cid-1");
        assertEq(nft.totalSupply(), 1);
        assertEq(nft.mintedCount(alice), 1);
        assertEq(nft.mintCostFor(alice), MINT_PRICE);
        assertEq(nft.remainingMints(alice), MAX_PER_WALLET - 1);
        assertTrue(nft.isURIUsed("ipfs://cid-1"));

        // Second mint must pay exact MINT_PRICE
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(ChatMintNFT.IncorrectPayment.selector, MINT_PRICE, 0));
        nft.mint("ipfs://cid-2");

        // Overpayment also rejected (strict msg.value == cost)
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(ChatMintNFT.IncorrectPayment.selector, MINT_PRICE, 0.002 ether));
        nft.mint{value: 0.002 ether}("ipfs://cid-2");

        // Free mint rejects non-zero payment
        vm.prank(bob);
        vm.expectRevert(abi.encodeWithSelector(ChatMintNFT.IncorrectPayment.selector, 0, MINT_PRICE));
        nft.mint{value: MINT_PRICE}("ipfs://bob-1");

        // Exact payment succeeds
        vm.prank(alice);
        uint256 secondId = nft.mint{value: MINT_PRICE}("ipfs://cid-2");
        assertEq(secondId, 2);
        assertEq(address(nft).balance, MINT_PRICE);
    }

    function test_PerWalletLimitIsCumulativeAcrossTransfers() public {
        vm.startPrank(alice);
        nft.mint("ipfs://a1");
        for (uint256 i = 2; i <= MAX_PER_WALLET; i++) {
            nft.mint{value: MINT_PRICE}(string.concat("ipfs://a", vm.toString(i)));
        }
        assertEq(nft.remainingMints(alice), 0);

        // Transfer all NFTs away — still cannot mint another
        for (uint256 i = 1; i <= MAX_PER_WALLET; i++) {
            nft.transferFrom(alice, bob, i);
        }
        assertEq(nft.balanceOf(alice), 0);

        vm.expectRevert(ChatMintNFT.WalletMintLimitReached.selector);
        nft.mint{value: MINT_PRICE}("ipfs://a6");
        vm.stopPrank();
    }

    function test_MaxSupplyEnforcement() public {
        ChatMintNFT smallNft = new ChatMintNFT("Small", "SML", 3, MINT_PRICE, 5, 1, treasury, owner);

        vm.prank(alice);
        smallNft.mint("ipfs://1");
        assertEq(smallNft.remainingMints(bob), 2);

        vm.prank(bob);
        smallNft.mint("ipfs://2");
        vm.prank(bob);
        smallNft.mint{value: MINT_PRICE}("ipfs://3");

        assertEq(smallNft.totalSupply(), 3);
        assertEq(smallNft.remainingMints(alice), 0);

        vm.prank(alice);
        vm.expectRevert(ChatMintNFT.MaxSupplyReached.selector);
        smallNft.mint{value: MINT_PRICE}("ipfs://4");
    }

    function test_EmptyAndDuplicateURIRejected() public {
        vm.prank(alice);
        vm.expectRevert(ChatMintNFT.EmptyTokenURI.selector);
        nft.mint("");

        vm.prank(alice);
        nft.mint("ipfs://unique");

        vm.prank(bob);
        vm.expectRevert(ChatMintNFT.TokenURIAlreadyUsed.selector);
        nft.mint("ipfs://unique");
    }

    function test_PauseBlocksMintOnlyNotTransfers() public {
        vm.prank(alice);
        uint256 tokenId = nft.mint("ipfs://pausable");

        vm.prank(owner);
        nft.pause();

        vm.prank(bob);
        vm.expectRevert(Pausable.EnforcedPause.selector);
        nft.mint("ipfs://while-paused");

        // Secondary market transfer remains enabled
        vm.prank(alice);
        nft.transferFrom(alice, bob, tokenId);
        assertEq(nft.ownerOf(tokenId), bob);

        vm.prank(owner);
        nft.unpause();

        vm.prank(bob);
        nft.mint("ipfs://after-unpause");
        assertEq(nft.totalSupply(), 2);
    }

    function test_ReentrancyBlockedOnMint() public {
        ReentrantMinter attacker = new ReentrantMinter(nft);
        attacker.attack("ipfs://legit-first");
        assertFalse(attacker.attackSucceeded());
        assertEq(nft.totalSupply(), 1);
        assertEq(nft.mintedCount(address(attacker)), 1);
    }

    function test_AdminControlsAndOwnable2Step() public {
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, alice));
        nft.pause();

        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, alice));
        nft.setMintPrice(0.01 ether);

        vm.prank(owner);
        nft.setMintPrice(0.005 ether);
        assertEq(nft.mintPrice(), 0.005 ether);

        vm.prank(owner);
        nft.setWalletLimits(10, 2);
        assertEq(nft.maxPerWallet(), 10);
        assertEq(nft.freeMintPerWallet(), 2);

        vm.prank(owner);
        vm.expectRevert(ChatMintNFT.InvalidFreeMintLimit.selector);
        nft.setWalletLimits(2, 3);

        vm.prank(owner);
        nft.transferOwnership(alice);
        // Owner has not changed yet until accepted
        assertEq(nft.owner(), owner);

        vm.prank(alice);
        nft.acceptOwnership();
        assertEq(nft.owner(), alice);
    }

    function test_Withdraw() public {
        vm.prank(owner);
        vm.expectRevert(ChatMintNFT.NothingToWithdraw.selector);
        nft.withdraw();

        vm.startPrank(alice);
        nft.mint("ipfs://1");
        nft.mint{value: MINT_PRICE}("ipfs://2");
        nft.mint{value: MINT_PRICE}("ipfs://3");
        vm.stopPrank();

        uint256 treasuryBefore = treasury.balance;
        vm.prank(owner);
        nft.withdraw();
        assertEq(address(nft).balance, 0);
        assertEq(treasury.balance - treasuryBefore, 2 * MINT_PRICE);

        // Failing treasury reverts cleanly
        RejectingTreasury badTreasury = new RejectingTreasury();
        vm.prank(owner);
        nft.setTreasury(address(badTreasury));

        vm.prank(bob);
        nft.mint("ipfs://b1");
        vm.prank(bob);
        nft.mint{value: MINT_PRICE}("ipfs://b2");

        vm.prank(owner);
        vm.expectRevert(ChatMintNFT.WithdrawFailed.selector);
        nft.withdraw();
    }
}
