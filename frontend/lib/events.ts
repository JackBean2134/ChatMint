import type { Address } from "viem";

export interface MintedEventRecord {
  minter: Address;
  tokenId: bigint;
  tokenURI: string;
  paidAmount: bigint;
  blockNumber: bigint;
  transactionHash: `0x${string}`;
  logIndex: number;
}

export interface RawMintedLog {
  args?: {
    minter?: Address;
    tokenId?: bigint;
    tokenURI?: string;
    paidAmount?: bigint;
  };
  blockNumber: bigint | null;
  transactionHash: `0x${string}` | null;
  logIndex: number | null;
}

export interface FetchMintedLogsParams {
  latestBlock: bigint;
  deployBlock: bigint;
  chunkSize?: bigint;
  maxScanBlocks?: bigint;
  minChunkSize?: bigint;
  fetchRange: (fromBlock: bigint, toBlock: bigint) => Promise<RawMintedLog[]>;
}

export interface FetchMintedLogsResult {
  items: MintedEventRecord[];
  scannedFromBlock: bigint;
  scannedToBlock: bigint;
  truncatedHistory: boolean;
}

const DEFAULT_CHUNK_SIZE = 10_000n;
const DEFAULT_MAX_SCAN_BLOCKS = 120_000n;
const DEFAULT_MIN_CHUNK_SIZE = 1_000n;

function isBlockRangeError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase();
  return (
    msg.includes("range") ||
    msg.includes("limit") ||
    msg.includes("exceed") ||
    msg.includes("too many") ||
    msg.includes("block")
  );
}

export function normalizeMintedLog(log: RawMintedLog): MintedEventRecord | null {
  const minter = log.args?.minter;
  const tokenId = log.args?.tokenId;
  const tokenURI = log.args?.tokenURI;
  const paidAmount = log.args?.paidAmount;

  if (
    !minter ||
    tokenId === undefined ||
    typeof tokenURI !== "string" ||
    paidAmount === undefined ||
    log.blockNumber === null ||
    !log.transactionHash
  ) {
    return null;
  }

  return {
    minter,
    tokenId,
    tokenURI,
    paidAmount,
    blockNumber: log.blockNumber,
    transactionHash: log.transactionHash,
    logIndex: log.logIndex ?? 0,
  };
}

export function mergeMintedEvents(
  existing: MintedEventRecord[],
  incoming: MintedEventRecord[]
): MintedEventRecord[] {
  const byKey = new Map<string, MintedEventRecord>();
  for (const item of [...existing, ...incoming]) {
    const key = `${item.transactionHash.toLowerCase()}:${item.logIndex}`;
    byKey.set(key, item);
  }
  return Array.from(byKey.values()).sort((a, b) => {
    if (a.tokenId !== b.tokenId) {
      return b.tokenId > a.tokenId ? 1 : -1;
    }
    return b.logIndex - a.logIndex;
  });
}

/**
 * Fetches Minted contract logs backwards in bounded block chunks, adaptively shrinking
 * chunk size when public RPC providers reject wide eth_getLogs block ranges.
 */
export async function fetchMintedLogsChunked(
  params: FetchMintedLogsParams
): Promise<FetchMintedLogsResult> {
  const {
    latestBlock,
    deployBlock,
    fetchRange,
    chunkSize: initialChunk = DEFAULT_CHUNK_SIZE,
    maxScanBlocks = DEFAULT_MAX_SCAN_BLOCKS,
    minChunkSize = DEFAULT_MIN_CHUNK_SIZE,
  } = params;

  const safeDeployBlock = deployBlock > latestBlock ? 0n : deployBlock;
  const windowFloor =
    latestBlock >= maxScanBlocks ? latestBlock - maxScanBlocks + 1n : 0n;
  const scannedFromBlock = windowFloor > safeDeployBlock ? windowFloor : safeDeployBlock;
  const truncatedHistory = scannedFromBlock > safeDeployBlock;

  let cursorTo = latestBlock;
  let chunkSize = initialChunk;
  let collected: MintedEventRecord[] = [];

  while (cursorTo >= scannedFromBlock) {
    const candidateFrom =
      cursorTo + 1n > chunkSize ? cursorTo - chunkSize + 1n : 0n;
    const cursorFrom = candidateFrom > scannedFromBlock ? candidateFrom : scannedFromBlock;

    try {
      const logs = await fetchRange(cursorFrom, cursorTo);
      const normalized = logs
        .map(normalizeMintedLog)
        .filter((item): item is MintedEventRecord => item !== null);
      collected = mergeMintedEvents(collected, normalized);

      if (cursorFrom === 0n || cursorFrom <= scannedFromBlock) {
        break;
      }
      cursorTo = cursorFrom - 1n;
    } catch (error) {
      if (chunkSize > minChunkSize && isBlockRangeError(error)) {
        const halved = chunkSize / 2n;
        chunkSize = halved >= minChunkSize ? halved : minChunkSize;
        continue;
      }
      throw error;
    }
  }

  return {
    items: collected,
    scannedFromBlock,
    scannedToBlock: latestBlock,
    truncatedHistory,
  };
}
