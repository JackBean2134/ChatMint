"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { formatEther, type Address } from "viem";
import { usePublicClient, useWatchContractEvent } from "wagmi";
import { chatMintAbi } from "@/lib/chatmint-abi";
import {
  fetchMintedLogsChunked,
  mergeMintedEvents,
  normalizeMintedLog,
  type MintedEventRecord,
  type RawMintedLog,
} from "@/lib/events";
import { fetchIpfsMetadata, type NftMetadataView } from "@/lib/ipfs";
import { activeChain, getDeployBlock, getExplorerTxUrl } from "@/lib/wagmi";

interface MintedGalleryProps {
  contractAddress: Address | null;
  connectedAddress?: Address;
  refreshSignal: number;
}

const MAX_GALLERY_ITEMS = 12;

function shortAddress(addr: string): string {
  return `${addr.slice(0, 6)}...${addr.slice(-4)}`;
}

export function MintedGallery({
  contractAddress,
  connectedAddress,
  refreshSignal,
}: MintedGalleryProps) {
  const publicClient = usePublicClient({ chainId: activeChain.id });
  const [events, setEvents] = useState<MintedEventRecord[]>([]);
  const [metadataByUri, setMetadataByUri] = useState<Record<string, NftMetadataView | null>>({});
  const [filterMode, setFilterMode] = useState<"all" | "mine">("all");
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [scanNote, setScanNote] = useState<string | null>(null);

  const loadHistory = useCallback(async () => {
    if (!contractAddress || !publicClient) return;

    setLoading(true);
    setErrorMsg(null);
    try {
      const latestBlock = await publicClient.getBlockNumber();
      const deployBlock = getDeployBlock(activeChain.id);

      const result = await fetchMintedLogsChunked({
        latestBlock,
        deployBlock,
        fetchRange: async (fromBlock, toBlock) => {
          const logs = await publicClient.getContractEvents({
            address: contractAddress,
            abi: chatMintAbi,
            eventName: "Minted",
            fromBlock,
            toBlock,
          });
          return logs as unknown as RawMintedLog[];
        },
      });

      setEvents(result.items);
      setScanNote(
        result.truncatedHistory
          ? `已索引最近区块 ${result.scannedFromBlock.toString()} – ${result.scannedToBlock.toString()} 的铸造事件`
          : `已索引区块 ${result.scannedFromBlock.toString()} – ${result.scannedToBlock.toString()} 的全部铸造事件`
      );
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? `链上事件加载失败：${err.message}`
          : "链上事件加载失败，请检查 RPC 连接"
      );
    } finally {
      setLoading(false);
    }
  }, [contractAddress, publicClient]);

  useEffect(() => {
    void loadHistory();
  }, [loadHistory, refreshSignal]);

  useWatchContractEvent({
    address: contractAddress ?? undefined,
    abi: chatMintAbi,
    eventName: "Minted",
    chainId: activeChain.id,
    enabled: Boolean(contractAddress),
    onLogs(logs) {
      const incoming = (logs as unknown as RawMintedLog[])
        .map(normalizeMintedLog)
        .filter((item): item is MintedEventRecord => item !== null);
      if (incoming.length > 0) {
        setEvents((prev) => mergeMintedEvents(prev, incoming));
      }
    },
  });

  const visibleEvents = useMemo(() => {
    const filtered =
      filterMode === "mine" && connectedAddress
        ? events.filter(
            (item) => item.minter.toLowerCase() === connectedAddress.toLowerCase()
          )
        : events;
    return filtered.slice(0, MAX_GALLERY_ITEMS);
  }, [events, filterMode, connectedAddress]);

  useEffect(() => {
    const controller = new AbortController();
    const pendingUris = visibleEvents
      .map((item) => item.tokenURI)
      .filter((uri) => !(uri in metadataByUri));

    if (pendingUris.length === 0) return;

    void Promise.all(
      pendingUris.map(async (uri) => {
        const meta = await fetchIpfsMetadata(uri, { signal: controller.signal });
        if (controller.signal.aborted) return;
        setMetadataByUri((prev) => (uri in prev ? prev : { ...prev, [uri]: meta }));
      })
    );

    return () => controller.abort();
  }, [visibleEvents, metadataByUri]);

  if (!contractAddress) return null;

  return (
    <section className="panel galleryPanel">
      <div className="galleryHeader">
        <div>
          <h2>3. 链上铸造画廊（实时 `Minted` 事件索引）</h2>
          <p className="gallerySubtext">
            {scanNote ?? `通过 Viem 分片扫描 ${activeChain.name} 链上 Minted 日志并实时监听新铸造交易`}
          </p>
        </div>

        <div className="galleryControls">
          <button
            type="button"
            className={filterMode === "all" ? "btnPrimary btnCompact" : "btnSecondary btnCompact"}
            onClick={() => setFilterMode("all")}
          >
            全部 ({events.length})
          </button>
          <button
            type="button"
            className={filterMode === "mine" ? "btnPrimary btnCompact" : "btnSecondary btnCompact"}
            disabled={!connectedAddress}
            onClick={() => setFilterMode("mine")}
          >
            我的铸造
          </button>
          <button
            type="button"
            className="btnSecondary btnCompact"
            disabled={loading}
            onClick={() => void loadHistory()}
          >
            {loading ? "同步中..." : "刷新"}
          </button>
        </div>
      </div>

      {errorMsg && <div className="alertError">{errorMsg}</div>}

      {!loading && visibleEvents.length === 0 ? (
        <div className="emptyPreview emptyGallery">
          {filterMode === "mine"
            ? "当前钱包在该扫描窗口内暂无铸造记录。"
            : "当前扫描窗口内暂无 Minted 链上事件，铸造首枚 NFT 后将实时显示在这里。"}
        </div>
      ) : (
        <div className="galleryGrid">
          {visibleEvents.map((item) => {
            const meta = metadataByUri[item.tokenURI];
            const txUrl = getExplorerTxUrl(item.transactionHash, activeChain.id);
            const isFree = item.paidAmount === 0n;

            return (
              <article
                key={`${item.transactionHash}-${item.logIndex}`}
                className="galleryCard"
              >
                {meta?.imageUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={meta.imageUrl}
                    alt={meta.name || `ChatMint #${item.tokenId.toString()}`}
                    className="galleryImg"
                    loading="lazy"
                  />
                ) : (
                  <div className="galleryImgPlaceholder">
                    {item.tokenURI in metadataByUri ? "IPFS 元数据加载失败" : "读取 IPFS 元数据中..."}
                  </div>
                )}

                <div className="galleryMeta">
                  <div className="galleryTitleRow">
                    <strong>{meta?.name || `ChatMint #${item.tokenId.toString()}`}</strong>
                    <span className={isFree ? "badgeFree" : "badgePaid"}>
                      {isFree ? "Free Mint" : `${formatEther(item.paidAmount)} ETH`}
                    </span>
                  </div>

                  {meta?.prompt && (
                    <p className="galleryPrompt" title={meta.prompt}>
                      {meta.prompt}
                    </p>
                  )}

                  <div className="galleryFooter">
                    <span>铸造者：{shortAddress(item.minter)}</span>
                    <span>Token #{item.tokenId.toString()}</span>
                  </div>

                  <div className="galleryFooter">
                    <span>区块 #{item.blockNumber.toString()}</span>
                    {txUrl ? (
                      <a
                        href={txUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="settingsLink galleryLink"
                      >
                        查看链上交易 ↗
                      </a>
                    ) : (
                      <code>{shortAddress(item.transactionHash)}</code>
                    )}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
