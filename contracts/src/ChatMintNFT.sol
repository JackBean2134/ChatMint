// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {ERC721} from "@openzeppelin/contracts/token/ERC721/ERC721.sol";
import {ERC721URIStorage} from "@openzeppelin/contracts/token/ERC721/extensions/ERC721URIStorage.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

/**
 * @title ChatMintNFT
 * @notice ERC-721 contract for AI-generated NFTs with immutable max supply,
 *         cumulative per-wallet mint caps, per-wallet free mint quota,
 *         URI deduplication, mint-only pause control, and two-step ownership.
 */
contract ChatMintNFT is ERC721URIStorage, Ownable2Step, Pausable, ReentrancyGuard {
    uint256 public immutable MAX_SUPPLY;

    uint256 public mintPrice;
    uint256 public maxPerWallet;
    uint256 public freeMintPerWallet;
    address public treasury;

    uint256 private _nextTokenId;

    mapping(address account => uint256 count) public mintedCount;
    mapping(bytes32 uriHash => bool used) private _usedURIs;

    error InvalidMaxSupply();
    error InvalidMaxPerWallet();
    error InvalidFreeMintLimit();
    error ZeroAddressTreasury();
    error EmptyTokenURI();
    error TokenURIAlreadyUsed();
    error MaxSupplyReached();
    error WalletMintLimitReached();
    error IncorrectPayment(uint256 expected, uint256 actual);
    error NothingToWithdraw();
    error WithdrawFailed();

    event Minted(address indexed minter, uint256 indexed tokenId, string tokenURI, uint256 paidAmount);
    event MintPriceUpdated(uint256 newPrice);
    event WalletLimitsUpdated(uint256 newMaxPerWallet, uint256 newFreeMintPerWallet);
    event TreasuryUpdated(address indexed newTreasury);
    event Withdrawn(address indexed to, uint256 amount);

    constructor(
        string memory name_,
        string memory symbol_,
        uint256 maxSupply_,
        uint256 mintPrice_,
        uint256 maxPerWallet_,
        uint256 freeMintPerWallet_,
        address treasury_,
        address initialOwner_
    ) ERC721(name_, symbol_) Ownable(initialOwner_) {
        if (maxSupply_ == 0) revert InvalidMaxSupply();
        if (maxPerWallet_ == 0) revert InvalidMaxPerWallet();
        if (freeMintPerWallet_ > maxPerWallet_) revert InvalidFreeMintLimit();
        if (treasury_ == address(0)) revert ZeroAddressTreasury();

        MAX_SUPPLY = maxSupply_;
        mintPrice = mintPrice_;
        maxPerWallet = maxPerWallet_;
        freeMintPerWallet = freeMintPerWallet_;
        treasury = treasury_;
        _nextTokenId = 1;
    }

    /**
     * @notice Mint a single NFT with an immutable metadata URI (e.g. ipfs://...).
     * @dev Uses nonReentrant + CEI to prevent _safeMint callback reentrancy from
     *      bypassing per-wallet free mint or max mint quotas.
     */
    function mint(string calldata uri) external payable nonReentrant whenNotPaused returns (uint256 tokenId) {
        if (bytes(uri).length == 0) revert EmptyTokenURI();

        tokenId = _nextTokenId;
        if (tokenId > MAX_SUPPLY) revert MaxSupplyReached();

        uint256 userMinted = mintedCount[msg.sender];
        if (userMinted >= maxPerWallet) revert WalletMintLimitReached();

        bytes32 uriHash = keccak256(bytes(uri));
        if (_usedURIs[uriHash]) revert TokenURIAlreadyUsed();

        uint256 requiredCost = userMinted < freeMintPerWallet ? 0 : mintPrice;
        if (msg.value != requiredCost) {
            revert IncorrectPayment(requiredCost, msg.value);
        }

        // Effects before external _safeMint callback.
        _nextTokenId = tokenId + 1;
        mintedCount[msg.sender] = userMinted + 1;
        _usedURIs[uriHash] = true;

        emit Minted(msg.sender, tokenId, uri, msg.value);

        _safeMint(msg.sender, tokenId);
        _setTokenURI(tokenId, uri);
    }

    /**
     * @notice Total number of NFTs minted so far.
     */
    function totalSupply() public view returns (uint256) {
        return _nextTokenId - 1;
    }

    /**
     * @notice Exact wei cost required for `account` to mint its next NFT.
     */
    function mintCostFor(address account) public view returns (uint256) {
        return mintedCount[account] < freeMintPerWallet ? 0 : mintPrice;
    }

    /**
     * @notice Remaining mintable NFTs for `account`, bounded by both wallet cap and global supply.
     */
    function remainingMints(address account) external view returns (uint256) {
        uint256 minted = mintedCount[account];
        if (minted >= maxPerWallet) {
            return 0;
        }
        uint256 walletRemaining = maxPerWallet - minted;
        uint256 supplyRemaining = MAX_SUPPLY - totalSupply();
        return walletRemaining < supplyRemaining ? walletRemaining : supplyRemaining;
    }

    /**
     * @notice Check whether a tokenURI has already been minted.
     */
    function isURIUsed(string calldata uri) external view returns (bool) {
        return _usedURIs[keccak256(bytes(uri))];
    }

    function pause() external onlyOwner {
        _pause();
    }

    function unpause() external onlyOwner {
        _unpause();
    }

    function setMintPrice(uint256 newPrice) external onlyOwner {
        mintPrice = newPrice;
        emit MintPriceUpdated(newPrice);
    }

    function setWalletLimits(uint256 newMaxPerWallet, uint256 newFreeMintPerWallet) external onlyOwner {
        if (newMaxPerWallet == 0) revert InvalidMaxPerWallet();
        if (newFreeMintPerWallet > newMaxPerWallet) revert InvalidFreeMintLimit();

        maxPerWallet = newMaxPerWallet;
        freeMintPerWallet = newFreeMintPerWallet;
        emit WalletLimitsUpdated(newMaxPerWallet, newFreeMintPerWallet);
    }

    function setTreasury(address newTreasury) external onlyOwner {
        if (newTreasury == address(0)) revert ZeroAddressTreasury();
        treasury = newTreasury;
        emit TreasuryUpdated(newTreasury);
    }

    function withdraw() external nonReentrant onlyOwner {
        uint256 balance = address(this).balance;
        if (balance == 0) revert NothingToWithdraw();

        emit Withdrawn(treasury, balance);

        (bool ok,) = treasury.call{value: balance}("");
        if (!ok) revert WithdrawFailed();
    }
}
