"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  BaseError,
  ContractFunctionRevertedError,
  formatEther,
  type Address,
} from "viem";
import {
  useAccount,
  useConnect,
  useDisconnect,
  usePublicClient,
  useReadContracts,
  useSwitchChain,
  useWaitForTransactionReceipt,
  useWriteContract,
} from "wagmi";
import { chatMintAbi } from "@/lib/chatmint-abi";
import { activeChain, getContractAddress } from "@/lib/wagmi";
import { PromptAssistant } from "@/components/PromptAssistant";
import { ModelSettings, defaultChannel, type ChannelSettings } from "@/components/ModelSettings";
import { MintedGallery } from "@/components/MintedGallery";
import { CHAT_PRESETS, IMAGE_PRESETS, toOverride } from "@/lib/ai-providers";

interface GeneratedAsset {
  imageCID: string;
  discardToken?: string;
  previewUrl: string;
  prompt: string;
  name: string;
  tokenURI?: string;
  metadataCID?: string;
}


const SETTINGS_STORAGE_KEY = "chatmint.modelSettings.v1";

type WorkflowStage =
  | "idle"
  | "generating"
  | "ready"
  | "verifying_chain"
  | "awaiting_wallet"
  | "confirming"
  | "minted";

function formatContractError(err: unknown): string {
  if (err instanceof BaseError) {
    const revertError = err.walk((e) => e instanceof ContractFunctionRevertedError);
    if (revertError instanceof ContractFunctionRevertedError) {
      const errorName = revertError.data?.errorName;
      switch (errorName) {
        case "EnforcedPause":
          return "合约当前已暂停铸造，请稍后再试。";
        case "MaxSupplyReached":
          return "已达到全局最大供应量，无法继续铸造。";
        case "WalletMintLimitReached":
          return "当前地址已达到单地址累计铸造上限。";
        case "TokenURIAlreadyUsed":
          return "该作品 tokenURI 已被铸造，请重新生成作品。";
        case "IncorrectPayment":
          return "支付金额与链上最新铸造价格不一致，已拦截交易。";
        default:
          return `合约执行拒绝：${errorName || revertError.shortMessage}`;
      }
    }
    return err.shortMessage || err.message;
  }
  return err instanceof Error ? err.message : "未知错误，请重试";
}

export function ChatMintWorkbench() {
  const contractAddress = useMemo(() => getContractAddress(), []);
  const { address, isConnected, chainId } = useAccount();
  const { connect, connectors, isPending: isConnecting } = useConnect();
  const { disconnect } = useDisconnect();
  const { switchChain } = useSwitchChain();
  const publicClient = usePublicClient({ chainId: activeChain.id });
  const { writeContractAsync } = useWriteContract();

  const [prompt, setPrompt] = useState("");
  // 用户在「想法描述」框里写的内容：不点 AI 也能直接拿去生图
  const [brief, setBrief] = useState("");
  const [chatChannel, setChatChannel] = useState<ChannelSettings>(() => defaultChannel(CHAT_PRESETS));
  const [imageChannel, setImageChannel] = useState<ChannelSettings>(() => defaultChannel(IMAGE_PRESETS));
  const [nftName, setNftName] = useState("");
  const [stage, setStage] = useState<WorkflowStage>("idle");
  const [asset, setAsset] = useState<GeneratedAsset | null>(null);
  /** 图生成出来了但服务端没取回来：只展示原图，不能铸造 */
  const [previewOnlyUrl, setPreviewOnlyUrl] = useState<string | null>(null);
  const [txHash, setTxHash] = useState<`0x${string}` | undefined>(undefined);
  const [galleryRefreshSignal, setGalleryRefreshSignal] = useState(0);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [noticeMsg, setNoticeMsg] = useState<string | null>(null);

  // 只存本标签页：Key 不落盘、不进 localStorage，关标签页即失效
  useEffect(() => {
    try {
      const raw = window.sessionStorage.getItem(SETTINGS_STORAGE_KEY);
      if (!raw) return;
      const saved = JSON.parse(raw) as { chat?: ChannelSettings; image?: ChannelSettings };
      if (saved.chat) setChatChannel({ ...defaultChannel(CHAT_PRESETS), ...saved.chat });
      if (saved.image) setImageChannel({ ...defaultChannel(IMAGE_PRESETS), ...saved.image });
    } catch {
      // 配置损坏就按默认值来
    }
  }, []);

  // 只在用户真正改动时写会话缓存，避免首帧把默认值覆盖到已保存的配置上
  const persistChannel = (next: { chat?: ChannelSettings; image?: ChannelSettings }) => {
    try {
      const raw = window.sessionStorage.getItem(SETTINGS_STORAGE_KEY);
      const prev = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
      window.sessionStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify({ ...prev, ...next }));
    } catch {
      // 隐私模式下 sessionStorage 可能不可写
    }
  };

  const handleChatChannel = (next: ChannelSettings) => {
    setChatChannel(next);
    persistChannel({ chat: next });
  };

  const handleImageChannel = (next: ChannelSettings) => {
    setImageChannel(next);
    persistChannel({ image: next });
  };

  // 只有用户真的填了 Key 才走请求级覆盖；否则完全沿用部署方环境变量，
  // 免得出现「用 A 家的 key 去打 B 家的接入点」这种 401
  const chatOverride = chatChannel.apiKey.trim() ? toOverride(chatChannel) : undefined;
  const imageOverride = imageChannel.apiKey.trim() ? toOverride(imageChannel) : undefined;

  const contractBase = contractAddress
    ? ({ address: contractAddress, abi: chatMintAbi, chainId: activeChain.id } as const)
    : null;

  const { data: globalReads, refetch: refetchGlobal } = useReadContracts({
    contracts: contractBase
      ? [
        { ...contractBase, functionName: "totalSupply" },
        { ...contractBase, functionName: "MAX_SUPPLY" },
        { ...contractBase, functionName: "paused" },
        { ...contractBase, functionName: "mintPrice" },
        { ...contractBase, functionName: "maxPerWallet" },
        { ...contractBase, functionName: "freeMintPerWallet" },
      ]
      : [],
    query: { enabled: Boolean(contractBase) },
  });

  const { data: userReads, refetch: refetchUser } = useReadContracts({
    contracts:
      contractBase && address
        ? [
          { ...contractBase, functionName: "mintedCount", args: [address] },
          { ...contractBase, functionName: "remainingMints", args: [address] },
          { ...contractBase, functionName: "mintCostFor", args: [address] },
        ]
        : [],
    query: { enabled: Boolean(contractBase && address) },
  });

  const { isLoading: isConfirming, isSuccess: isConfirmed } = useWaitForTransactionReceipt({
    hash: txHash,
    chainId: activeChain.id,
  });

  const totalSupply = globalReads?.[0]?.result as bigint | undefined;
  const maxSupply = globalReads?.[1]?.result as bigint | undefined;
  const isPaused = globalReads?.[2]?.result as boolean | undefined;
  const baseMintPrice = globalReads?.[3]?.result as bigint | undefined;
  const maxPerWallet = globalReads?.[4]?.result as bigint | undefined;
  const freeMintPerWallet = globalReads?.[5]?.result as bigint | undefined;

  const userMintedCount = userReads?.[0]?.result as bigint | undefined;
  const userRemaining = userReads?.[1]?.result as bigint | undefined;
  const displayedMintCost = userReads?.[2]?.result as bigint | undefined;

  const refreshChainState = useCallback(async () => {
    await Promise.all([refetchGlobal(), refetchUser()]);
  }, [refetchGlobal, refetchUser]);

  const handleGenerate = async () => {
    setErrorMsg(null);
    setNoticeMsg(null);
    setPreviewOnlyUrl(null);

    // 直接写描述 / 直接写提示词，两条路都放行
    const effectivePrompt = (prompt.trim() || brief.trim()).slice(0, 1000);

    if (!effectivePrompt) {
      setErrorMsg("请先写下想画的内容：可以填「AI 提示词」，也可以写在下面的「想法描述」里。");
      return;
    }

    // 重新生成时回收上一张已固定但未铸造的图片，避免占用 Pinata 存储；
    // 已铸造的作品不能回收（tokenURI 已指向它），只清理页面状态开启新一轮
    if (stage === "minted") {
      setAsset(null);
      setTxHash(undefined);
    } else if (asset?.imageCID && asset?.discardToken) {
      void fetch("/api/discard-artwork", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          imageCID: asset.imageCID,
          discardToken: asset.discardToken,
        }),
      }).catch(() => undefined);
      setAsset(null);
    } else if (asset?.imageCID) {
      setAsset(null);
    }

    setStage("generating");
    setTxHash(undefined);

    try {
      const response = await fetch("/api/generate-artwork", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          prompt: effectivePrompt,
          name: nftName.trim() || undefined,
          provider: imageOverride,
        }),
      });

      const data = (await response.json()) as Partial<GeneratedAsset> & {
        error?: string;
        ipfsReady?: boolean;
      };

      // 图已经生成、但服务端没能把它转存到 IPFS：先给用户看这张图
      if (data.previewUrl && data.ipfsReady === false) {
        setPreviewOnlyUrl(data.previewUrl);
        throw new Error("图片已生成，但没能转存到 IPFS —— 右侧可以直接看到这张图。");
      }

      if (!response.ok || !data.imageCID || !data.previewUrl) {
        throw new Error(data.error || "AI 生图或图片上传 IPFS 失败");
      }

      setAsset({
        imageCID: data.imageCID,
        discardToken: data.discardToken,
        previewUrl: data.previewUrl,
        prompt: data.prompt || effectivePrompt,
        name: data.name || nftName.trim() || `ChatMint #${Date.now()}`,
      });
      setStage("ready");
      setNoticeMsg("图片已生成并完成 IPFS 固定；点击铸造时会再固定元数据 JSON 并核验链上额度。");
    } catch (err) {
      setStage("idle");
      setErrorMsg(err instanceof Error ? err.message : "生成失败，请稍后重试");
    }
  };


  /**
   * Mandatory pre-transaction guard:
   * Re-fetches fresh on-chain pause status, remaining wallet/global quota, URI uniqueness,
   * and exact mintCostFor(address) immediately before prompting the user's wallet.
   */
  const executeMintWithFreshGuard = async () => {
    setErrorMsg(null);
    setNoticeMsg(null);

    if (!asset) {
      setErrorMsg("请先生成并固定作品元数据。");
      return;
    }
    if (!isConnected || !address) {
      setErrorMsg("请先连接钱包。");
      return;
    }
    if (chainId !== activeChain.id) {
      switchChain({ chainId: activeChain.id });
      setErrorMsg(`请先切换到目标网络：${activeChain.name}`);
      return;
    }
    if (!contractAddress || !publicClient) {
      setErrorMsg("未配置有效的合约地址或 RPC 客户端。");
      return;
    }

    setStage("verifying_chain");


    try {
      let tokenURI = asset.tokenURI;
      if (!tokenURI) {
        const pinResponse = await fetch("/api/pin-metadata", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            imageCID: asset.imageCID,
            name: asset.name,
            description: undefined,
            prompt: asset.prompt,
          }),
        });
        const pinData = (await pinResponse.json()) as {
          tokenURI?: string;
          metadataCID?: string;
          error?: string;
        };
        if (!pinResponse.ok || !pinData.tokenURI) {
          throw new Error(pinData.error || "元数据上链前固定失败，请重试");
        }
        tokenURI = pinData.tokenURI;
        setAsset({ ...asset, tokenURI, metadataCID: pinData.metadataCID });
      }


      const [freshPaused, freshRemaining, freshCost, uriUsed] = await publicClient.multicall({
        allowFailure: false,
        contracts: [
          { address: contractAddress, abi: chatMintAbi, functionName: "paused" },
          {
            address: contractAddress,
            abi: chatMintAbi,
            functionName: "remainingMints",
            args: [address as Address],
          },
          {
            address: contractAddress,
            abi: chatMintAbi,
            functionName: "mintCostFor",
            args: [address as Address],
          },
          {
            address: contractAddress,
            abi: chatMintAbi,
            functionName: "isURIUsed",
            args: [tokenURI],
          },
        ],
      });

      await refreshChainState();

      if (freshPaused) {
        setStage("ready");
        setErrorMsg("链上最新状态：合约已暂停铸造，已拦截本次交易。");
        return;
      }

      if (freshRemaining === 0n) {
        setStage("ready");
        setErrorMsg("链上最新状态：已无可用铸造额度（达到单地址上限或全局最大供应量）。");
        return;
      }

      if (uriUsed) {
        setStage("ready");
        setErrorMsg("链上最新状态：该 tokenURI 已被铸造，请重新生成新作品。");
        return;
      }

      if (displayedMintCost !== undefined && freshCost !== displayedMintCost) {
        setStage("ready");
        setNoticeMsg(
          `链上铸造价格已更新：由 ${formatEther(displayedMintCost)} ETH 变更为 ${formatEther(
            freshCost
          )} ETH。页面价格已同步，请确认最新价格后再次点击铸造。`
        );
        return;
      }

      const simulation = await publicClient.simulateContract({
        address: contractAddress,
        abi: chatMintAbi,
        functionName: "mint",
        args: [tokenURI],
        value: freshCost,
        account: address,
      });

      setStage("awaiting_wallet");
      const hash = await writeContractAsync(simulation.request);
      setTxHash(hash);
      setStage("confirming");

      await publicClient.waitForTransactionReceipt({ hash });
      await refreshChainState();

      setAsset((prev) => (prev ? { ...prev, discardToken: undefined } : prev));
      setGalleryRefreshSignal((n) => n + 1);
      setStage("minted");
      setNoticeMsg("铸造成功！NFT 已上链确认。");
    } catch (err) {
      setStage("ready");
      setErrorMsg(formatContractError(err));
    }
  };

  const wrongChain = isConnected && chainId !== activeChain.id;

  return (
    <main className="container">
      <header className="header">
        <div>
          <h1>ChatMint</h1>
          <p className="subtitle">AI 生图 · Pinata IPFS 不可变元数据 · 链上透明限购铸造</p>
        </div>

        <div className="walletBox">
          {isConnected ? (
            <>
              <span className="pill">
                {address?.slice(0, 6)}...{address?.slice(-4)}
              </span>
              {wrongChain && (
                <button
                  type="button"
                  className="btnSecondary"
                  onClick={() => switchChain({ chainId: activeChain.id })}
                >
                  切换至 {activeChain.name}
                </button>
              )}
              <button type="button" className="btnSecondary" onClick={() => disconnect()}>
                断开连接
              </button>
            </>
          ) : (
            <button
              type="button"
              className="btnPrimary"
              disabled={isConnecting || connectors.length === 0}
              onClick={() => connect({ connector: connectors[0] })}
            >
              {isConnecting ? "连接中..." : "连接钱包"}
            </button>
          )}
        </div>
      </header>

      {!contractAddress && (
        <div className="alertWarning">
          尚未配置 <code>NEXT_PUBLIC_CONTRACT_ADDRESS</code>，请先部署合约并填写环境变量。
        </div>
      )}

      <section className="statsGrid">
        <div className="statCard">
          <span className="statLabel">总供应进度</span>
          <strong className="statValue">
            {totalSupply !== undefined && maxSupply !== undefined
              ? `${totalSupply.toString()} / ${maxSupply.toString()}`
              : "--"}
          </strong>
        </div>
        <div className="statCard">
          <span className="statLabel">合约状态</span>
          <strong className="statValue">
            {isPaused === undefined ? "--" : isPaused ? "已暂停" : "铸造开放中"}
          </strong>
        </div>
        <div className="statCard">
          <span className="statLabel">本次铸造应付</span>
          <strong className="statValue">
            {displayedMintCost === undefined
              ? baseMintPrice !== undefined
                ? `${formatEther(baseMintPrice)} ETH（连接后核验免费额度）`
                : "--"
              : displayedMintCost === 0n
                ? "0 ETH（Free Mint 免费额度）"
                : `${formatEther(displayedMintCost)} ETH`}
          </strong>
        </div>
        <div className="statCard">
          <span className="statLabel">当前地址剩余额度</span>
          <strong className="statValue">
            {userRemaining !== undefined && maxPerWallet !== undefined && userMintedCount !== undefined
              ? `${userRemaining.toString()} 枚（已铸 ${userMintedCount.toString()} / 上限 ${maxPerWallet.toString()}，前 ${freeMintPerWallet?.toString() ?? "1"} 枚免费）`
              : "连接钱包查看"}
          </strong>
        </div>
      </section>

      <section className="workspaceGrid">
        <div className="panel">
          <h2>1. 描述你想创作的 NFT</h2>
          <ModelSettings
            chat={chatChannel}
            image={imageChannel}
            onChatChange={handleChatChannel}
            onImageChange={handleImageChannel}
          />
          <label className="fieldLabel" htmlFor="nft-name">
            作品名称（可选）
          </label>
          <input
            id="nft-name"
            className="input"
            type="text"
            placeholder="例如：Cyberpunk Lotus #01"
            value={nftName}
            onChange={(e) => setNftName(e.target.value)}
            maxLength={80}
          />

          <label className="fieldLabel" htmlFor="prompt">
            AI 提示词（Prompt，也可直接写中文）
          </label>
          <textarea
            id="prompt"
            className="textarea"
            rows={4}
            placeholder="例如：A neon origami crane floating above a rainy Tokyo street, volumetric lighting, ultra-detailed"
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            maxLength={1000}
          />
          <PromptAssistant
            draft={brief}
            onDraftChange={setBrief}
            fallbackPrompt={prompt}
            provider={chatOverride}
            onApply={(nextPrompt, nextName) => {
              setPrompt(nextPrompt.slice(0, 1000));
              if (nextName && !nftName.trim()) {
                setNftName(nextName.slice(0, 80));
              }
            }}
          />


          <div className="actions">
            <button
              type="button"
              className="btnPrimary"
              disabled={stage === "generating" || stage === "verifying_chain" || stage === "awaiting_wallet" || stage === "confirming"}
              onClick={handleGenerate}
            >
              {stage === "generating"
                ? "AI 生图并上传 IPFS 中..."
                : stage === "minted"
                  ? "再生成一件作品"
                  : "生成作品并上传 Pinata"}
            </button>

            <button
              type="button"
              className="btnAccent"
              disabled={
                !asset ||
                !isConnected ||
                !contractAddress ||
                stage === "generating" ||
                stage === "verifying_chain" ||
                stage === "awaiting_wallet" ||
                stage === "confirming" ||
                stage === "minted"
              }
              onClick={executeMintWithFreshGuard}
            >
              {stage === "verifying_chain"
                ? "核验最新链上额度与价格..."
                : stage === "awaiting_wallet"
                  ? "请在钱包中确认签名..."
                  : stage === "minted"
                    ? "本次作品已铸造完成"
                    : stage === "confirming" || isConfirming
                      ? "链上交易确认中..."
                      : "核验并铸造 NFT"}
            </button>
          </div>

          {noticeMsg && <div className="alertInfo">{noticeMsg}</div>}
          {errorMsg && <div className="alertError">{errorMsg}</div>}
          {txHash && (
            <div className="txBox">
              交易哈希：<code>{txHash}</code>{" "}
              {isConfirmed ? "✅ 已确认" : isConfirming ? "⏳ 确认中" : ""}
            </div>
          )}
        </div>

        <div className="panel previewPanel">
          <h2>2. 预览与链上元数据</h2>
          {asset ? (
            <div className="previewContent">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={asset.previewUrl} alt="Generated AI NFT Preview" className="previewImg" />
              <div className="metaList">
                <div>
                  <span>Image CID：</span>
                  <code>{asset.imageCID}</code>
                </div>
                <div>
                  <span>Metadata CID：</span>
                  <code>{asset.metadataCID ?? "点击铸造时生成"}</code>
                </div>
                <div>
                  <span>tokenURI：</span>
                  <code>{asset.tokenURI ?? "点击铸造时生成"}</code>
                </div>
              </div>
            </div>
          ) : previewOnlyUrl ? (
            <div className="previewContent">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={previewOnlyUrl} alt="Generated artwork (not pinned)" className="previewImg" />
              <div className="metaList">
                <div>
                  <span>IPFS：</span>
                  <code>未转存（服务端取不回这张图）</code>
                </div>
                <div>
                  <span>原图地址：</span>
                  <code className="breakAll">{previewOnlyUrl}</code>
                </div>
                <div>
                  <span>能做什么：</span>
                  <span>换一个直接返回 base64 的厂商，或给部署环境配代理后重新生成</span>
                </div>
              </div>
            </div>
          ) : (
            <div className="emptyPreview">生成后的作品预览与 IPFS URI 将显示在这里</div>
          )}
        </div>
      </section>

      <MintedGallery
        contractAddress={contractAddress}
        connectedAddress={address}
        refreshSignal={galleryRefreshSignal}
      />
    </main>
  );
}
