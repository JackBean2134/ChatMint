import { createConfig, http, injected } from "wagmi";
import { foundry, sepolia } from "wagmi/chains";
import { isAddress, type Address } from "viem";

const configuredChainId = Number(process.env.NEXT_PUBLIC_CHAIN_ID || sepolia.id);
const customRpcUrl = process.env.NEXT_PUBLIC_RPC_URL?.trim() || undefined;

export const SEPOLIA_DEPLOY_BLOCK = 12319284n;
export const activeChain = configuredChainId === foundry.id ? foundry : sepolia;

export const wagmiConfig = createConfig({
  chains: [sepolia, foundry],
  connectors: [injected()],
  transports: {
    [sepolia.id]: http(configuredChainId === sepolia.id ? customRpcUrl : undefined),
    [foundry.id]: http(configuredChainId === foundry.id ? customRpcUrl : "http://127.0.0.1:8545"),
  },
  ssr: true,
});

export function getContractAddress(): Address | null {
  const addr = process.env.NEXT_PUBLIC_CONTRACT_ADDRESS?.trim();
  if (!addr || !isAddress(addr) || addr === "0x0000000000000000000000000000000000000000") {
    return null;
  }
  return addr;
}

export function getDeployBlock(chainId: number = activeChain.id): bigint {
  const raw = process.env.NEXT_PUBLIC_DEPLOY_BLOCK?.trim();
  if (raw && /^\d+$/.test(raw)) {
    return BigInt(raw);
  }
  return chainId === sepolia.id ? SEPOLIA_DEPLOY_BLOCK : 0n;
}

export function getExplorerTxUrl(txHash: string, chainId: number = activeChain.id): string | null {
  if (chainId === sepolia.id) {
    return `https://sepolia.etherscan.io/tx/${txHash}`;
  }
  return null;
}

export function getExplorerAddressUrl(address: string, chainId: number = activeChain.id): string | null {
  if (chainId === sepolia.id) {
    return `https://sepolia.etherscan.io/address/${address}`;
  }
  return null;
}
