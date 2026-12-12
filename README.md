# ChatMint

> 用一句自然语言生成一张图，直接铸造成 ERC-721。

[![CI](https://github.com/JackBean2134/ChatMint/actions/workflows/test.yml/badge.svg)](https://github.com/JackBean2134/ChatMint/actions/workflows/test.yml)
![Solidity](https://img.shields.io/badge/Solidity-^0.8.20-363636)
![Foundry](https://img.shields.io/badge/Built%20with-Foundry-000000)
![Next.js](https://img.shields.io/badge/Next.js-14-black)
![License: MIT](https://img.shields.io/badge/License-MIT-yellow)

ChatMint 是一个 AI 生成 NFT 的完整 DApp：用户在输入框里描述想要的画面，或者干脆用中文说一句需求让 AI 帮忙改写提示词；生图结果自动固定到 IPFS，确认后由钱包签名，把 `tokenURI` 铸造成链上 NFT。

![ChatMint 工作台](screenshot.png)


整个项目分成两部分：

- `contracts/` —— Solidity + Foundry 实现的 ERC-721 铸造合约，含上限、限购、免费额度、URI 去重、暂停与提现。
- `frontend/` —— Next.js 14 App Router + wagmi v2 / viem 的交互层，以及负责生图、IPFS 固定的服务端路由。

## 目录

- [工作流程](#工作流程)
- [核心特性](#核心特性)
- [技术栈](#技术栈)
- [目录结构](#目录结构)
- [合约设计](#合约设计)
- [服务端接口](#服务端接口)
- [快速开始](#快速开始)
- [部署合约](#部署合约)
- [测试](#测试)
- [安全设计](#安全设计)
- [已知限制](#已知限制)
- [License](#license)

## 工作流程

```mermaid
flowchart LR
    A["自然语言需求<br/>（可选）"] --> B["/api/chat<br/>提示词优化"]
    B --> C["主 Prompt 输入框"]
    C --> D["/api/generate-artwork<br/>生图 + 固定图片"]
    D --> E["IPFS 预览"]
    E --> F["/api/pin-metadata<br/>固定元数据 JSON"]
    F --> G["链上复核<br/>multicall ×4"]
    G --> H["simulateContract<br/>交易预演"]
    H --> I["钱包签名 mint()"]
    I --> J["NFT 上链"]
```

关键点在于**生图与元数据固定是拆开的**：先出图、先预览，用户确认要铸了才写元数据。这样既避免单次请求跑太久，也不会让用户为没看中的图付 IPFS 托管成本。

## 核心特性

**合约侧**

- 全局 `MAX_SUPPLY` 不可变，铸造到顶直接 revert
- 单地址累计限购 `maxPerWallet`，跨转账不重置
- 前 `freeMintPerWallet` 枚免费，之后按 `mintPrice` 收费，金额不符即 revert
- `tokenURI` 去重：同一 URI 只能铸一次，防止两个 token 指向同一份资产
- `Pausable` 只挡铸造、不挡转账；`Ownable2Step` 两步移交所有权
- 提现只打到 `treasury`，走 `nonReentrant`

**前端与服务端**

- 铸造前用 `multicall` 一次重读暂停状态、剩余额度、应付款、URI 占用，价格漂移时中断并要求二次确认
- 复核通过后先 `simulateContract` 预演，再发签名请求，把 revert 前置到签名之前
- AI 生图、提示词优化、IPFS 固定全部在 Route Handler 内完成，API Key 与 Pinata JWT 不出服务端
- 对话与生图支持内置多厂商预设（DeepSeek / 方舟 / 百炼 / 智谱 / 硅基流动 / OpenAI / OpenRouter），也可在页面填自己的 Key，按请求覆盖、用完即弃
- 生图响应的四种结构（`data[]` / `images[]` / `output.choices[]` / `message.images[]`）在服务端归一化，换厂商、换模型都不用改代码
- 用户放弃或重新生成作品时主动回收旧图，已铸造成功的作品受状态守卫保护、不会被误删

## 技术栈

| 层 | 选型 |
| --- | --- |
| 合约 | Solidity `^0.8.20`、OpenZeppelin（ERC721 / ERC721URIStorage / Ownable2Step / Pausable / ReentrancyGuard） |
| 合约工具链 | Foundry（forge / cast / anvil）、`forge script` 部署 |
| 前端 | Next.js 14 App Router、React 18、TypeScript `strict` |
| 链上交互 | wagmi v2、viem v2、TanStack Query v5 |
| 服务端 | Next.js Route Handlers（Node runtime）、Pinata IPFS |
| CI | GitHub Actions：`forge fmt --check` / `forge build --sizes` / `forge test -vvv` |

## 目录结构

```text
ChatMint/
├── contracts/
│   ├── src/ChatMintNFT.sol          # ERC-721 铸造合约
│   ├── test/ChatMintNFT.t.sol       # 10 个 Foundry 测试用例
│   ├── script/DeployChatMint.s.sol  # 部署脚本（读环境变量）
│   └── foundry.toml
├── frontend/
│   ├── app/
│   │   ├── api/chat/route.ts             # 自然语言 → 结构化提示词
│   │   ├── api/generate-artwork/route.ts # 生图 + 固定图片到 IPFS
│   │   ├── api/pin-metadata/route.ts     # 固定元数据 JSON
│   │   ├── api/discard-artwork/route.ts  # 放弃作品时 unpin 图片
│   │   ├── page.tsx / layout.tsx / globals.css
│   ├── components/
│   │   ├── ChatMintWorkbench.tsx   # 工作台：生图、预览、铸造全流程
│   │   └── PromptAssistant.tsx     # 对话式提示词助手
│   └── lib/
│       ├── server/ai-image.ts      # 生图 provider 封装（服务端专用）
│       ├── server/pinata.ts        # IPFS 固定与回滚（服务端专用）
│       ├── chatmint-abi.ts
│       └── wagmi.ts
└── .github/workflows/test.yml
```

## 合约设计

### 构造参数

```solidity
constructor(
    string memory name_,
    string memory symbol_,
    uint256 maxSupply_,
    uint256 mintPrice_,
    uint256 maxPerWallet_,
    uint256 freeMintPerWallet_,
    address treasury_,
    address initialOwner_
)
```

部署脚本 `DeployChatMint.s.sol` 会从环境变量读取，缺省值为：

| 变量 | 缺省 | 说明 |
| --- | --- | --- |
| `NFT_NAME` | `ChatMint` | 合约名称 |
| `NFT_SYMBOL` | `CMINT` | 代币符号 |
| `MAX_SUPPLY` | `1000` | 全局上限，部署后不可改 |
| `MINT_PRICE_WEI` | `0.001 ether` | 免费额度用尽后的单价 |
| `MAX_PER_WALLET` | `5` | 单地址累计限购 |
| `FREE_MINT_PER_WALLET` | `1` | 单地址免费额度 |
| `TREASURY_ADDRESS` | 部署者 | 提现接收地址 |
| `INITIAL_OWNER` | 部署者 | 初始 owner |

### 对外函数

| 函数 | 类型 | 说明 |
| --- | --- | --- |
| `mint(string uri)` | payable | 铸造一枚，`payable` 值必须精确等于 `mintCostFor(msg.sender)` |
| `totalSupply()` | view | 已铸造总数（`_nextTokenId - 1`） |
| `mintedCount(address)` | view | 该地址累计铸造数，公开 mapping |
| `mintCostFor(address)` | view | 该地址下一次铸造应付金额 |
| `remainingMints(address)` | view | 剩余额度，取「钱包剩余」与「全局剩余」的较小值 |
| `isURIUsed(string)` | view | 该 URI 是否已被铸造（内部按 `keccak256` 哈希存） |
| `pause()` / `unpause()` | onlyOwner | 只影响铸造，不影响转账 |
| `setMintPrice(uint256)` | onlyOwner | 调整单价 |
| `setWalletLimits(uint256,uint256)` | onlyOwner | 调整限购与免费额度，带参数校验 |
| `setTreasury(address)` | onlyOwner | 更换提现地址，拒绝零地址 |
| `withdraw()` | onlyOwner, nonReentrant | 全额打到 `treasury` |

### 错误与事件

自定义 error 替代 `require` 字符串，省 gas 也便于前端解码：

`InvalidMaxSupply` / `InvalidMaxPerWallet` / `InvalidFreeMintLimit` / `ZeroAddressTreasury` / `EmptyTokenURI` / `TokenURIAlreadyUsed` / `MaxSupplyReached` / `WalletMintLimitReached` / `IncorrectPayment(expected, actual)` / `NothingToWithdraw` / `WithdrawFailed`

事件：`Minted(minter, tokenId, tokenURI, paidAmount)`、`MintPriceUpdated`、`WalletLimitsUpdated`、`TreasuryUpdated`、`Withdrawn`

## 服务端接口

四个 Route Handler 全部是 `runtime = "nodejs"`，密钥只在服务端读取。

### `POST /api/chat`

把中文自然语言需求转成英文生图提示词，返回结构化 JSON。

```jsonc
// request（provider 可选：浏览器里填了 Key 才会带，覆盖服务端环境变量）
{
  "messages": [{ "role": "user", "content": "雨夜霓虹街头的折纸鹤，赛博朋克风" }],
  "provider": { "apiKey": "sk-...", "endpoint": "https://api.deepseek.com/v1/chat/completions", "model": "deepseek-chat" }
}

// response
{ "reply": "把它改写成了……", "prompt": "a neon origami crane ...", "name": "Neon Crane" }
```

最多 8 条消息、单条 800 字；`AI_CHAT_API_KEY` 缺省时回退到 `AI_IMAGE_API_KEY`。`maxDuration = 60`。

`provider` 里的 `endpoint` 必须命中 `lib/server/provider-override.ts` 的白名单（https + 已知厂商域名），否则 400 —— 这层校验是为了防止 Route Handler 被当成任意地址的代理（SSRF）。`response_format: json_object` 只对支持该参数的厂商发送。

### `POST /api/generate-artwork`

生图并固定图片，返回预览地址，不写元数据。

```jsonc
{ "prompt": "a neon origami crane ...", "name": "Neon Crane",
  "provider": { "apiKey": "sk-...", "endpoint": "https://ark.cn-beijing.volces.com/api/v3/images/generations", "model": "doubao-seedream-5-5-261028", "size": "1024x1024" } }
// → { "imageCID": "Qm...", "previewUrl": "https://gateway.../Qm...", "prompt": "...", "name": "..." }
```

`provider` 规则同上（可选、需命中白名单）。`maxDuration = 120`。

各家 `/images/generations` 的响应结构并不统一，服务端统一做了一次归一化，所以换厂商、换模型都不用改代码：

| 厂商 | 图片字段落点 | 支持 `response_format=b64_json` |
| --- | --- | --- |
| OpenAI DALL·E | `data[].url` / `data[].b64_json` | 支持 |
| OpenAI gpt-image 系列 | `data[].b64_json` | **不支持**，本来就只回 base64 |
| 火山方舟 Seedream | `data[].b64_json` / `data[].url` | 支持（默认走 base64） |
| 硅基流动 | `images[].url`（字段名是 `images`，不是 `data`） | 不支持 |
| 阿里百炼 Qwen-Image | `output.choices[].message.content[].image` | 部分模型同步调用支持 |
| 智谱 CogView | `data[].url` | 不支持 |
| OpenRouter | `choices[].message.images[].image_url.url`（Data URL） | 不适用 |

归一化层会递归找出 `data[].b64_json`、`images[].url`、`output.choices[].message.content[].image`、`message.images[].image_url.url`、裸 `data:image/...` 这几种形态，嗅探 PNG/JPEG/WebP 头字节确定 MIME。

图片取不回来时的处理：

1. 下载重试 3 次（退避 1.2s / 2.4s；401/403/404/410 视为签名过期，不重试）。
2. 仍失败且第一跳没要过 base64，就**用同一 prompt 再请求一次 `b64_json`** 把图救回来（会多一次生图调用，可用 `AI_IMAGE_B64_FALLBACK=off` 关掉）。
3. 还是失败，返回 `502` 并带上 `{ "ipfsReady": false, "previewUrl": "<原始 CDN 链接>" }`，页面会直接展示这张图并说明「没能转存 IPFS」，不会整页报错。

### `POST /api/pin-metadata`

按 ERC-721 Metadata 规范组装并固定 JSON，返回 `tokenURI`。

```jsonc
{ "imageCID": "Qm...", "name": "Neon Crane", "description": "...", "prompt": "..." }
// → { "metadataCID": "Qm...", "tokenURI": "ipfs://Qm..." }
```

`maxDuration = 30`。

### `POST /api/discard-artwork`

用户重新生成或放弃作品时，把已固定的图片 unpin 掉，避免长期占用存储。

```jsonc
{ "imageCID": "Qm..." }
// → { "unpinned": true, "imageCID": "Qm..." }
```

`maxDuration = 15`。前端只在**未铸造成功**时调用（`stage !== "minted"`），已上链的作品不会被回收。

## 快速开始

### 1. 克隆与依赖

```bash
git clone https://github.com/JackBean2134/ChatMint.git
cd ChatMint
git submodule update --init --recursive   # OpenZeppelin / forge-std
```

### 2. 合约

```bash
cd contracts
forge build
forge test -vvv
```

### 3. 前端

```bash
cd frontend
npm install
cp .env.example .env.local
```

在 `.env.local` 中填写：

| 变量 | 作用域 | 说明 |
| --- | --- | --- |
| `AI_IMAGE_API_KEY` | 服务端 | 生图 provider 的 Key |
| `AI_IMAGE_API_URL` | 服务端 | 缺省 `https://api.openai.com/v1/images/generations` |
| `AI_IMAGE_MODEL` | 服务端 | 缺省 `gpt-image-1` |
| `AI_CHAT_API_KEY` | 服务端 | 提示词优化用，可留空（回退到 `AI_IMAGE_API_KEY`） |
| `AI_CHAT_API_URL` | 服务端 | 缺省 `https://api.openai.com/v1/chat/completions` |
| `AI_CHAT_MODEL` | 服务端 | 缺省 `gpt-4o-mini` |
| `PINATA_JWT` | 服务端 | Pinata 上传凭据 |
| `PINATA_GATEWAY_URL` | 服务端 | 缺省 `https://gateway.pinata.cloud/ipfs` |
| `NEXT_PUBLIC_CONTRACT_ADDRESS` | 客户端 | 已部署合约地址，未填时页面会提示 |
| `NEXT_PUBLIC_CHAIN_ID` | 客户端 | 缺省 `11155111`（Sepolia）；`31337` 切到本地 Anvil |
| `NEXT_PUBLIC_RPC_URL` | 客户端 | 自定义 RPC，留空用公共节点 |

> **红线**：`AI_IMAGE_API_KEY`、`AI_CHAT_API_KEY`、`PINATA_JWT` 严禁加 `NEXT_PUBLIC_` 前缀，也不要出现在任何 `"use client"` 组件里。

```bash
bash scripts/dev.sh   # http://localhost:3000（WSL / Linux 推荐入口）
npm run typecheck     # tsc --noEmit
```

`scripts/dev.sh` 会自动挑一个可用的 Linux `node`，并在启动前把 `.env.local` 里的 `HTTPS_PROXY` 交给 Node 内置 `fetch`（见下一节）。如果你确认自己的网络不需要代理，`npm run dev` 效果一样。

### 4. 本地网络与代理（中国大陆环境常踩）

Node 内置的 `fetch` **不读** `HTTP_PROXY` / `HTTPS_PROXY`，所以常见现象是 `curl` 能通、页面里却报 `fetch failed` 或 `The operation was aborted due to timeout`。这个开关必须在**进程启动时**通过 `--use-env-proxy`（或 `NODE_USE_ENV_PROXY=1`）打开，写在 `.env.local` 里对 Next 而言已经太晚。

省事的办法是把代理写进 `.env.local`，然后用仓库自带的启动脚本 —— 它会在启动 Node 之前读出来：

```bash
# .env.local
HTTPS_PROXY=http://127.0.0.1:7890
HTTP_PROXY=http://127.0.0.1:7890
```

```bash
bash scripts/dev.sh
```

脚本没在 `.env.local` 里找到代理时，会探测 7890 / 7891 / 10809 / 1080 这些常见本机端口，连得通就自动用。

想手动控制（比如用 `npm run dev`）：

```bash
export HTTPS_PROXY=http://127.0.0.1:7890   # 换成你自己的代理端口
export HTTP_PROXY="$HTTPS_PROXY"
export NODE_USE_ENV_PROXY=1
npm run dev
```

PowerShell：

```powershell
$env:HTTPS_PROXY="http://127.0.0.1:7890"; $env:HTTP_PROXY=$env:HTTPS_PROXY; $env:NODE_USE_ENV_PROXY="1"; npm run dev
```

> 不想折腾代理也可以：在页面「模型设置」里换成当前网络能直达的厂商（对话与生图可分别选），或直接填自己的 Key。

## 部署合约

```bash
cd contracts
export SEPOLIA_RPC_URL="https://sepolia.infura.io/v3/<key>"
export PRIVATE_KEY="0x..."          # 只用于本地签名，不要提交
export MAX_SUPPLY=1000
export MINT_PRICE_WEI=1000000000000000   # 0.001 ether
forge script script/DeployChatMint.s.sol:DeployChatMintScript \
  --rpc-url $SEPOLIA_RPC_URL \
  --private-key $PRIVATE_KEY \
  --broadcast
```

部署完成后把打印出的地址填进前端的 `NEXT_PUBLIC_CONTRACT_ADDRESS`。

**本地联调**（不起真实链）：

```bash
anvil                                # 终端 A
forge script script/DeployChatMint.s.sol:DeployChatMintScript \
  --rpc-url http://127.0.0.1:8545 \
  --broadcast --private-key <anvil 私钥>   # 终端 B
```

前端把 `NEXT_PUBLIC_CHAIN_ID` 设成 `31337` 即可。

**Vercel 部署**：仓库根目录没有 `package.json`，导入时 **Root Directory 必须填 `frontend`**，否则构建会失败。

## 测试

`contracts/test/ChatMintNFT.t.sol` 共 10 个用例：

| 用例 | 覆盖点 |
| --- | --- |
| `test_InitialState` | 初始供应量、价格、额度与 owner |
| `test_ConstructorValidation` | 非法构造参数（零上限、免费额度超限购、零地址金库） |
| `test_FreeFirstMintAndPaidSubsequentMints` | 首枚免费、后续收费、金额不符被拒 |
| `test_PerWalletLimitIsCumulativeAcrossTransfers` | 转出 NFT 后限购计数不重置 |
| `test_MaxSupplyEnforcement` | 铸造到 `MAX_SUPPLY` 后 revert |
| `test_EmptyAndDuplicateURIRejected` | 空 URI 与重复 URI 均被拒 |
| `test_PauseBlocksMintOnlyNotTransfers` | 暂停是否只挡铸造 |
| `test_ReentrancyBlockedOnMint` | 恶意 minter 在回调中重入被拦截 |
| `test_AdminControlsAndOwnable2Step` | 管理函数权限与两步移交 |
| `test_Withdraw` | 提现到 `treasury`、余额为零时 revert |

CI 在每次 push 与 PR 上执行 `forge fmt --check`、`forge build --sizes`、`forge test -vvv`。

## 安全设计

1. **CEI + `nonReentrant`**：`mint` 先更新 `_nextTokenId`、`mintedCount`、`_usedURIs`，再调用 `_safeMint`，避免回调重入绕过免费额度或限购。
2. **URI 去重**：按 `keccak256(uri)` 存 `_usedURIs`，同一份元数据只能对应一个 token。
3. **金额精确校验**：`msg.value` 必须等于 `mintCostFor(msg.sender)`，多付少付都 revert，不存在"多付不退"。
4. **交易前置校验**：前端在签名前用 `multicall` 复读四项链上状态，价格或额度变化时中断并要求确认，再 `simulateContract` 预演一次。
5. **密钥隔离**：生图与 Pinata 凭据只在 Route Handler 中读取，客户端仅调用项目自身的 API 路由。
6. **存储回收**：用户放弃或重新生成作品时，前端调用 `/api/discard-artwork` 把已固定的图片 unpin；该调用带 `stage !== "minted"` 守卫，已上链作品的图片不会被回收。注意元数据固定失败时不会自动回滚，需要用户重新生成才会被清理。
7. **提现不可篡改去向**：`withdraw` 只会打到 `treasury`，且 `onlyOwner + nonReentrant`，不能指定任意收款地址。

## 已知限制

- 生图与 IPFS 固定依赖第三方 provider：对话与生图已支持多厂商预设与自带 Key，但 Pinata 仍只认部署方的 JWT。
- 火山方舟默认返回 CDN 链接，其域名 `ark-acg-cn-beijing.tos-cn-beijing.volces.com` 在国内部分网络下不可达；代码对支持该参数的厂商优先请求 `b64_json` 绕过下载，并在只回 URL 时自动再要一次 base64 兜底。仍取不回的图会在页面上展示原图但无法铸造。
- 提示词助手只处理最近 8 条消息，长对话会丢失早期设定。
- 合约目前只在测试网验证，未经审计，请勿直接用于主网资金场景。
- CI 目前只覆盖合约侧，前端 `typecheck` / `build` 仍需本地执行。
- `gateway.pinata.cloud` 在部分地区访问不稳定，预览图可能加载慢，建议换成自建网关。

## License

合约源码采用 MIT 许可（见各文件 SPDX 头）。
