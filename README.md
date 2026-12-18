# ChatMint

> 用一句自然语言生成一张图，直接铸造成 ERC-721。
> Describe an image in one sentence — mint it straight to ERC-721.

[![CI](https://github.com/JackBean2134/ChatMint/actions/workflows/test.yml/badge.svg)](https://github.com/JackBean2134/ChatMint/actions/workflows/test.yml)
![Solidity](https://img.shields.io/badge/Solidity-^0.8.20-363636)
![Foundry](https://img.shields.io/badge/Built%20with-Foundry-000000)
![Next.js](https://img.shields.io/badge/Next.js-14-black)
![Cloudflare Workers](https://img.shields.io/badge/Deployed%20on-Cloudflare%20Workers-orange)
![License: MIT](https://img.shields.io/badge/License-MIT-yellow)

**语言 / Language** · 简体中文 · [English](#english)

**在线体验 / Live Demo** · https://chatmint.jackbean2134.workers.dev

![ChatMint 工作台 / ChatMint workbench](screenshot.png)

---

## 简体中文

ChatMint 是一个 AI 生成 NFT 的完整 DApp：用户在输入框里描述想要的画面，或者干脆用中文说一句需求让 AI 帮忙改写提示词；生图结果自动固定到 IPFS，确认后由钱包签名，把 `tokenURI` 铸造成链上 NFT。

项目分为两部分：

- `contracts/` —— Solidity + Foundry 实现的 ERC-721 铸造合约，含上限、限购、免费额度、URI 去重、暂停与提现。
- `frontend/` —— Next.js 14 App Router + wagmi v2 / viem 的交互层，以及负责生图、IPFS 固定的服务端路由。通过 OpenNext 部署在 Cloudflare Workers 上。

### 目录

- [工作流程](#工作流程)
- [核心特性](#核心特性)
- [技术栈](#技术栈)
- [目录结构](#目录结构)
- [合约设计](#合约设计)
- [服务端接口](#服务端接口)
- [快速开始](#快速开始)
- [部署](#部署)
- [测试](#测试)
- [安全设计](#安全设计)
- [已知限制](#已知限制)

### 工作流程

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

### 核心特性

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
- 用户放弃或重新生成作品时主动回收旧图，已铸造成功的作品受状态守卫保护、不会被误删；回收请求需携带服务端签发的 **HMAC-SHA256 时效令牌**
- `Minted` 链上事件画廊：自适应分片回扫 + `useWatchContractEvent` 实时监听新铸造

### 技术栈

| 层 | 选型 |
| --- | --- |
| 合约 | Solidity `^0.8.20`、OpenZeppelin（ERC721 / ERC721URIStorage / Ownable2Step / Pausable / ReentrancyGuard） |
| 合约工具链 | Foundry（forge / cast / anvil）、`forge script` 部署 |
| 前端 | Next.js 14 App Router、React 18、TypeScript `strict` |
| 链上交互 | wagmi v2、viem v2、TanStack Query v5 |
| 服务端 | Next.js Route Handlers（Node runtime）、Pinata IPFS |
| 部署 | OpenNext（`@opennextjs/cloudflare`）+ Cloudflare Workers（`nodejs_compat`） |
| CI | GitHub Actions：`forge fmt --check` / `forge build --sizes` / `forge test -vvv`；前端 `npm ci` / `tsc --noEmit` / 单元测试 |

### 目录结构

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
│   │   ├── api/discard-artwork/route.ts  # 放弃作品时 unpin 图片（HMAC 令牌校验）
│   │   ├── page.tsx / layout.tsx / providers.tsx / globals.css
│   ├── components/
│   │   ├── ChatMintWorkbench.tsx   # 工作台：生图、预览、铸造全流程
│   │   ├── MintedGallery.tsx       # 链上 Minted 事件画廊
│   │   ├── ModelSettings.tsx       # 模型 / BYOK 设置
│   │   └── PromptAssistant.tsx     # 对话式提示词助手
│   ├── lib/
│   │   ├── server/ai-image.ts      # 生图 provider 封装（服务端专用）
│   │   ├── server/pinata.ts        # IPFS 固定与回滚（服务端专用）
│   │   ├── server/discard-token.ts # HMAC-SHA256 时效令牌（服务端专用）
│   │   ├── server/provider-override.ts # BYOK 白名单校验
│   │   ├── ai-providers.ts         # 厂商预设
│   │   ├── events.ts               # 链上事件分片索引
│   │   ├── ipfs.ts                 # IPFS 元数据解析
│   │   ├── chatmint-abi.ts
│   │   └── wagmi.ts
│   ├── tests/                      # node --test 单元测试
│   ├── scripts/dev.sh              # 带代理探测的本地启动脚本
│   ├── wrangler.jsonc              # Cloudflare Workers 配置
│   ├── open-next.config.ts         # OpenNext 适配器配置
│   ├── DEPLOY.md                   # Cloudflare 部署说明
│   └── .env.example
└── .github/workflows/test.yml
```

### 合约设计

#### 构造参数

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

#### 对外函数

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

#### 错误与事件

自定义 error 替代 `require` 字符串，省 gas 也便于前端解码：

`InvalidMaxSupply` / `InvalidMaxPerWallet` / `InvalidFreeMintLimit` / `ZeroAddressTreasury` / `EmptyTokenURI` / `TokenURIAlreadyUsed` / `MaxSupplyReached` / `WalletMintLimitReached` / `IncorrectPayment(expected, actual)` / `NothingToWithdraw` / `WithdrawFailed`

事件：`Minted(minter, tokenId, tokenURI, paidAmount)`、`MintPriceUpdated`、`WalletLimitsUpdated`、`TreasuryUpdated`、`Withdrawn`

### 服务端接口

四个 Route Handler 全部是 `runtime = "nodejs"`，密钥只在服务端读取。

#### `POST /api/chat`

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

#### `POST /api/generate-artwork`

生图并固定图片，返回预览地址，不写元数据。

```jsonc
{ "prompt": "a neon origami crane ...", "name": "Neon Crane",
  "provider": { "apiKey": "sk-...", "endpoint": "https://ark.cn-beijing.volces.com/api/v3/images/generations", "model": "doubao-seedream-5-5-261028", "size": "1024x1024" } }
// → { "imageCID": "Qm...", "previewUrl": "https://gateway.../Qm...", "prompt": "...", "name": "...", "discardToken": "..." }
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

#### `POST /api/pin-metadata`

按 ERC-721 Metadata 规范组装并固定 JSON，返回 `tokenURI`。

```jsonc
{ "imageCID": "Qm...", "name": "Neon Crane", "description": "...", "prompt": "..." }
// → { "metadataCID": "Qm...", "tokenURI": "ipfs://Qm..." }
```

`maxDuration = 30`。

#### `POST /api/discard-artwork`

用户重新生成或放弃作品时，把已固定的图片 unpin 掉，避免长期占用存储。

```jsonc
{ "imageCID": "Qm...", "discardToken": "1797606470779.ZSUKK..." }
// → { "unpinned": true, "imageCID": "Qm..." }
```

`maxDuration = 15`。`discardToken` 是 `/api/generate-artwork` 服务端用 HMAC-SHA256 签发的时效令牌（`timingSafeEqual` 校验），绑定目标 CID，防止未授权调用者恶意 unpin 他人资产。前端只在**未铸造成功**时调用（`stage !== "minted"`），已上链的作品不会被回收。

### 快速开始

#### 1. 克隆与依赖

```bash
git clone https://github.com/JackBean2134/ChatMint.git
cd ChatMint
git submodule update --init --recursive   # OpenZeppelin / forge-std
```

#### 2. 合约

```bash
cd contracts
forge build
forge test -vvv
```

#### 3. 前端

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

#### 4. 本地网络与代理（中国大陆环境常踩）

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

### 部署

#### 部署合约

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

#### Cloudflare Workers（当前线上方案）

线上地址：https://chatmint.jackbean2134.workers.dev

4 条 API 路由使用 `node:crypto` 与 `Buffer`，必须跑在 Node 运行时，因此选择 **OpenNext（`@opennextjs/cloudflare` 1.15.1）+ `nodejs_compat`**，而不是 `next-on-pages`。

```bash
cd frontend
npm install
npx wrangler login

# 1) 敏感配置走 Secret，不进仓库
npx wrangler secret put AI_IMAGE_API_KEY
npx wrangler secret put AI_CHAT_API_KEY
npx wrangler secret put PINATA_JWT

# 2) 构建（构建期会读取 .env.local 里的 NEXT_PUBLIC_* 并内联进产物）
npm run cf:build

# 3) 部署前先把 .env.local 移开：其中若含 HTTP_PROXY/HTTPS_PROXY，
#    wrangler 会拿它去连 Cloudflare API，代理未开就报 fetch failed
mv .env.local .env.build
npm run cf:deploy
mv .env.build .env.local
```

`wrangler.jsonc` 的 `vars` 放非敏感项（生图/对话接口 URL、模型名、合约地址、链 ID 等），完整说明与踩坑记录见 [`frontend/DEPLOY.md`](frontend/DEPLOY.md)。

> 版本约束：`@opennextjs/cloudflare` 1.16 起只支持 Next 15.5+，本项目锁 Next 14.2.x，需固定 1.15.1。
> 中国大陆网络直连 `*.workers.dev` 不稳定，面向国内访问建议在 Cloudflare 绑定自定义域名。

#### Vercel

仓库根目录没有 `package.json`，导入时 **Root Directory 必须填 `frontend`**，否则构建会失败。

### 测试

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

前端 `frontend/tests/` 下共 8 个 `node --test` 用例，覆盖 HMAC 丢弃令牌、BYOK 白名单校验、生图响应归一化与链上事件分片。

CI 在每次 push 与 PR 上执行：

- 合约：`forge fmt --check`、`forge build --sizes`、`forge test -vvv`
- 前端：`npm ci`、`npm run typecheck`、`npm test`

### 安全设计

1. **CEI + `nonReentrant`**：`mint` 先更新 `_nextTokenId`、`mintedCount`、`_usedURIs`，再调用 `_safeMint`，避免回调重入绕过免费额度或限购。
2. **URI 去重**：按 `keccak256(uri)` 存 `_usedURIs`，同一份元数据只能对应一个 token。
3. **金额精确校验**：`msg.value` 必须等于 `mintCostFor(msg.sender)`，多付少付都 revert，不存在"多付不退"。
4. **交易前置校验**：前端在签名前用 `multicall` 复读四项链上状态，价格或额度变化时中断并要求确认，再 `simulateContract` 预演一次。
5. **密钥隔离**：生图与 Pinata 凭据只在 Route Handler 中读取，客户端仅调用项目自身的 API 路由。
6. **存储回收鉴权**：用户放弃或重新生成作品时，前端携带服务端签发的 HMAC-SHA256 时效令牌调用 `/api/discard-artwork` 把已固定的图片 unpin，令牌绑定目标 CID（`timingSafeEqual` 校验）；该调用带 `stage !== "minted"` 守卫，已上链作品的图片不会被回收。注意元数据固定失败时不会自动回滚，需要用户重新生成才会被清理。
7. **提现不可篡改去向**：`withdraw` 只会打到 `treasury`，且 `onlyOwner + nonReentrant`，不能指定任意收款地址。
8. **SSRF 防护**：BYOK 的 `endpoint` 只能命中 https 白名单域名。

### 已知限制

- 生图与 IPFS 固定依赖第三方 provider：对话与生图已支持多厂商预设与自带 Key，但 Pinata 仍只认部署方的 JWT。
- 火山方舟默认返回 CDN 链接，其域名 `ark-acg-cn-beijing.tos-cn-beijing.volces.com` 在国内部分网络下不可达；代码对支持该参数的厂商优先请求 `b64_json` 绕过下载，并在只回 URL 时自动再要一次 base64 兜底。仍取不回的图会在页面上展示原图但无法铸造。
- 火山方舟账号需先在控制台开通对应 Seedream 模型，否则接口返回 `ModelNotOpen`。
- 提示词助手只处理最近 8 条消息，长对话会丢失早期设定。
- 合约目前只在测试网验证，未经审计，请勿直接用于主网资金场景。
- CI 已覆盖合约侧与前端 typecheck / 单元测试，前端 `next build` 仍需本地或部署平台执行。
- `gateway.pinata.cloud` 在部分地区访问不稳定，预览图可能加载慢，建议换成自建网关。

### License

合约源码采用 MIT 许可（见各文件 SPDX 头）。

---

## English

ChatMint is a complete DApp for AI-generated NFTs: describe what you want in the input box — or just type one sentence in Chinese and let the AI rewrite it into a prompt. The generated artwork is pinned to IPFS automatically, and once you confirm, your wallet signs a transaction that mints the `tokenURI` as an on-chain NFT.

The project is split into two parts:

- `contracts/` — an ERC-721 minting contract written in Solidity + Foundry, with global supply cap, per-wallet limits, free quota, URI deduplication, pausable minting and treasury withdrawals.
- `frontend/` — the Next.js 14 App Router + wagmi v2 / viem interaction layer and the server routes that handle image generation and IPFS pinning. Deployed to Cloudflare Workers via OpenNext.

### Table of Contents

- [Workflow](#workflow)
- [Key Features](#key-features)
- [Tech Stack](#tech-stack)
- [Project Structure](#project-structure)
- [Contract Design](#contract-design)
- [Server API](#server-api)
- [Getting Started](#getting-started)
- [Deployment](#deployment)
- [Tests](#tests)
- [Security Design](#security-design)
- [Known Limitations](#known-limitations)

### Workflow

```mermaid
flowchart LR
    A["Natural-language request<br/>(optional)"] --> B["/api/chat<br/>prompt optimization"]
    B --> C["Main prompt input"]
    C --> D["/api/generate-artwork<br/>generate + pin image"]
    D --> E["IPFS preview"]
    E --> F["/api/pin-metadata<br/>pin metadata JSON"]
    F --> G["On-chain re-check<br/>multicall ×4"]
    G --> H["simulateContract<br/>tx simulation"]
    H --> I["Wallet signs mint()"]
    I --> J["NFT on-chain"]
```

The key design point is that **image generation and metadata pinning are decoupled**: generate and preview first, and only write metadata once the user confirms the mint. This keeps a single request short and avoids paying IPFS hosting for artwork nobody mints.

### Key Features

**Contract**

- Immutable global `MAX_SUPPLY`; minting reverts once the cap is reached
- Cumulative per-wallet limit `maxPerWallet`, not reset by transfers
- First `freeMintPerWallet` mints are free, later ones cost `mintPrice`; mismatched payment reverts
- `tokenURI` deduplication: each URI can only be minted once, so two tokens never point to the same asset
- `Pausable` blocks minting only, never transfers; `Ownable2Step` for two-step ownership transfer
- Withdrawals only ever go to `treasury`, guarded by `nonReentrant`

**Frontend & Server**

- Before minting, `multicall` re-reads paused state, remaining quota, amount due and URI usage in one shot; aborts and asks for confirmation if the price drifted
- After the re-check, `simulateContract` simulates the transaction so reverts surface before the wallet prompt
- AI image generation, prompt optimization and IPFS pinning all happen inside Route Handlers; API keys and the Pinata JWT never leave the server
- Chat and image generation ship with multi-vendor presets (DeepSeek / Volcengine Ark / DashScope / Zhipu / SiliconFlow / OpenAI / OpenRouter) and accept a user-supplied key in the UI, applied per request and discarded afterwards
- The four image-response shapes (`data[]` / `images[]` / `output.choices[]` / `message.images[]`) are normalized server-side, so switching vendors or models needs no code changes
- Discarded or regenerated artwork is actively unpinned; minted pieces are protected by a state guard and never removed. Discard requests must carry a server-issued **HMAC-SHA256 time-limited token**
- `Minted` event gallery: adaptive chunked backfill combined with `useWatchContractEvent` for live mint updates

### Tech Stack

| Layer | Choice |
| --- | --- |
| Contract | Solidity `^0.8.20`, OpenZeppelin (ERC721 / ERC721URIStorage / Ownable2Step / Pausable / ReentrancyGuard) |
| Contract toolchain | Foundry (forge / cast / anvil), `forge script` deployment |
| Frontend | Next.js 14 App Router, React 18, TypeScript `strict` |
| On-chain interaction | wagmi v2, viem v2, TanStack Query v5 |
| Server | Next.js Route Handlers (Node runtime), Pinata IPFS |
| Deployment | OpenNext (`@opennextjs/cloudflare`) + Cloudflare Workers (`nodejs_compat`) |
| CI | GitHub Actions: `forge fmt --check` / `forge build --sizes` / `forge test -vvv`; frontend `npm ci` / `tsc --noEmit` / unit tests |

### Project Structure

```text
ChatMint/
├── contracts/
│   ├── src/ChatMintNFT.sol          # ERC-721 minting contract
│   ├── test/ChatMintNFT.t.sol       # 10 Foundry test cases
│   ├── script/DeployChatMint.s.sol  # deployment script (reads env vars)
│   └── foundry.toml
├── frontend/
│   ├── app/
│   │   ├── api/chat/route.ts             # natural language → structured prompt
│   │   ├── api/generate-artwork/route.ts # generate + pin image to IPFS
│   │   ├── api/pin-metadata/route.ts     # pin metadata JSON
│   │   ├── api/discard-artwork/route.ts  # unpin discarded image (HMAC token check)
│   │   ├── page.tsx / layout.tsx / providers.tsx / globals.css
│   ├── components/
│   │   ├── ChatMintWorkbench.tsx   # workbench: generate, preview, mint
│   │   ├── MintedGallery.tsx       # on-chain Minted event gallery
│   │   ├── ModelSettings.tsx       # model / BYOK settings
│   │   └── PromptAssistant.tsx     # conversational prompt assistant
│   ├── lib/
│   │   ├── server/ai-image.ts      # image provider wrapper (server-only)
│   │   ├── server/pinata.ts        # IPFS pinning and rollback (server-only)
│   │   ├── server/discard-token.ts # HMAC-SHA256 time-limited token (server-only)
│   │   ├── server/provider-override.ts # BYOK allowlist validation
│   │   ├── ai-providers.ts         # vendor presets
│   │   ├── events.ts               # chunked on-chain event indexing
│   │   ├── ipfs.ts                 # IPFS metadata parsing
│   │   ├── chatmint-abi.ts
│   │   └── wagmi.ts
│   ├── tests/                      # node --test unit tests
│   ├── scripts/dev.sh              # local launcher with proxy detection
│   ├── wrangler.jsonc              # Cloudflare Workers config
│   ├── open-next.config.ts         # OpenNext adapter config
│   ├── DEPLOY.md                   # Cloudflare deployment notes
│   └── .env.example
└── .github/workflows/test.yml
```

### Contract Design

#### Constructor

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

`DeployChatMint.s.sol` reads these from environment variables (defaults below):

| Variable | Default | Description |
| --- | --- | --- |
| `NFT_NAME` | `ChatMint` | Contract name |
| `NFT_SYMBOL` | `CMINT` | Token symbol |
| `MAX_SUPPLY` | `1000` | Global cap, immutable after deployment |
| `MINT_PRICE_WEI` | `0.001 ether` | Price once the free quota is used up |
| `MAX_PER_WALLET` | `5` | Cumulative per-wallet limit |
| `FREE_MINT_PER_WALLET` | `1` | Free mints per wallet |
| `TREASURY_ADDRESS` | deployer | Withdrawal recipient |
| `INITIAL_OWNER` | deployer | Initial owner |

#### External Functions

| Function | Type | Description |
| --- | --- | --- |
| `mint(string uri)` | payable | Mint one token; `msg.value` must equal `mintCostFor(msg.sender)` exactly |
| `totalSupply()` | view | Total minted (`_nextTokenId - 1`) |
| `mintedCount(address)` | view | Cumulative mints for an address (public mapping) |
| `mintCostFor(address)` | view | Amount due for the next mint by this address |
| `remainingMints(address)` | view | Remaining quota: the smaller of wallet quota and global supply |
| `isURIUsed(string)` | view | Whether the URI was already minted (stored as `keccak256` hash) |
| `pause()` / `unpause()` | onlyOwner | Affects minting only, not transfers |
| `setMintPrice(uint256)` | onlyOwner | Update the mint price |
| `setWalletLimits(uint256,uint256)` | onlyOwner | Update wallet limits and free quota, with validation |
| `setTreasury(address)` | onlyOwner | Update treasury address, rejects zero address |
| `withdraw()` | onlyOwner, nonReentrant | Sends the full balance to `treasury` |

#### Errors & Events

Custom errors replace `require` strings — cheaper on gas and easier for the frontend to decode:

`InvalidMaxSupply` / `InvalidMaxPerWallet` / `InvalidFreeMintLimit` / `ZeroAddressTreasury` / `EmptyTokenURI` / `TokenURIAlreadyUsed` / `MaxSupplyReached` / `WalletMintLimitReached` / `IncorrectPayment(expected, actual)` / `NothingToWithdraw` / `WithdrawFailed`

Events: `Minted(minter, tokenId, tokenURI, paidAmount)`, `MintPriceUpdated`, `WalletLimitsUpdated`, `TreasuryUpdated`, `Withdrawn`

### Server API

All four Route Handlers use `runtime = "nodejs"`; secrets are only read on the server.

#### `POST /api/chat`

Turns a natural-language request into an English image prompt and returns structured JSON.

```jsonc
// request (provider is optional: only sent when the user entered a key in the browser; overrides server env)
{
  "messages": [{ "role": "user", "content": "雨夜霓虹街头的折纸鹤，赛博朋克风" }],
  "provider": { "apiKey": "sk-...", "endpoint": "https://api.deepseek.com/v1/chat/completions", "model": "deepseek-chat" }
}

// response
{ "reply": "把它改写成了……", "prompt": "a neon origami crane ...", "name": "Neon Crane" }
```

At most 8 messages, 800 characters each; falls back to `AI_IMAGE_API_KEY` when `AI_CHAT_API_KEY` is unset. `maxDuration = 60`.

`provider.endpoint` must hit the allowlist in `lib/server/provider-override.ts` (https + known vendor hosts), otherwise 400 — this prevents the Route Handler from being used as an open proxy (SSRF). `response_format: json_object` is only sent to vendors known to support it.

#### `POST /api/generate-artwork`

Generates the image and pins it, returning a preview URL without writing metadata.

```jsonc
{ "prompt": "a neon origami crane ...", "name": "Neon Crane",
  "provider": { "apiKey": "sk-...", "endpoint": "https://ark.cn-beijing.volces.com/api/v3/images/generations", "model": "doubao-seedream-5-5-261028", "size": "1024x1024" } }
// → { "imageCID": "Qm...", "previewUrl": "https://gateway.../Qm...", "prompt": "...", "name": "...", "discardToken": "..." }
```

Same `provider` rules (optional, allowlisted). `maxDuration = 120`.

`/images/generations` response shapes differ across vendors; the server normalizes them once, so swapping vendors or models needs no code changes:

| Vendor | Image field location | Supports `response_format=b64_json` |
| --- | --- | --- |
| OpenAI DALL·E | `data[].url` / `data[].b64_json` | Yes |
| OpenAI gpt-image series | `data[].b64_json` | **No** — base64 only by design |
| Volcengine Ark Seedream | `data[].b64_json` / `data[].url` | Yes (base64 by default) |
| SiliconFlow | `images[].url` (field is `images`, not `data`) | No |
| Alibaba DashScope Qwen-Image | `output.choices[].message.content[].image` | Some models (sync calls) |
| Zhipu CogView | `data[].url` | No |
| OpenRouter | `choices[].message.images[].image_url.url` (Data URL) | N/A |

The normalizer recursively finds `data[].b64_json`, `images[].url`, `output.choices[].message.content[].image`, `message.images[].image_url.url` and raw `data:image/...` payloads, sniffing PNG/JPEG/WebP magic bytes to determine the MIME type.

When the image cannot be fetched:

1. Download retries 3 times (backoff 1.2s / 2.4s; 401/403/404/410 are treated as expired signatures and not retried).
2. If it still fails and the first call did not request base64, the server **re-requests the same prompt with `b64_json`** to recover the image (one extra generation call; disable with `AI_IMAGE_B64_FALLBACK=off`).
3. If that also fails, it returns `502` with `{ "ipfsReady": false, "previewUrl": "<original CDN link>" }`; the page shows the image with a note that it could not be pinned to IPFS instead of failing outright.

#### `POST /api/pin-metadata`

Assembles and pins the JSON following the ERC-721 Metadata standard and returns the `tokenURI`.

```jsonc
{ "imageCID": "Qm...", "name": "Neon Crane", "description": "...", "prompt": "..." }
// → { "metadataCID": "Qm...", "tokenURI": "ipfs://Qm..." }
```

`maxDuration = 30`.

#### `POST /api/discard-artwork`

Unpins the pinned image when the user regenerates or abandons artwork, avoiding long-term storage waste.

```jsonc
{ "imageCID": "Qm...", "discardToken": "1797606470779.ZSUKK..." }
// → { "unpinned": true, "imageCID": "Qm..." }
```

`maxDuration = 15`. `discardToken` is a time-limited token issued by `/api/generate-artwork` and signed with HMAC-SHA256 (verified with `timingSafeEqual`), bound to the target CID so unauthorized callers cannot unpin other people's assets. The frontend only calls it when **the mint has not succeeded** (`stage !== "minted"`); minted artwork is never reclaimed.

### Getting Started

#### 1. Clone & Install

```bash
git clone https://github.com/JackBean2134/ChatMint.git
cd ChatMint
git submodule update --init --recursive   # OpenZeppelin / forge-std
```

#### 2. Contracts

```bash
cd contracts
forge build
forge test -vvv
```

#### 3. Frontend

```bash
cd frontend
npm install
cp .env.example .env.local
```

Fill in `.env.local`:

| Variable | Scope | Description |
| --- | --- | --- |
| `AI_IMAGE_API_KEY` | server | Key for the image-generation provider |
| `AI_IMAGE_API_URL` | server | Default `https://api.openai.com/v1/images/generations` |
| `AI_IMAGE_MODEL` | server | Default `gpt-image-1` |
| `AI_CHAT_API_KEY` | server | Used for prompt optimization; optional (falls back to `AI_IMAGE_API_KEY`) |
| `AI_CHAT_API_URL` | server | Default `https://api.openai.com/v1/chat/completions` |
| `AI_CHAT_MODEL` | server | Default `gpt-4o-mini` |
| `PINATA_JWT` | server | Pinata upload credential |
| `PINATA_GATEWAY_URL` | server | Default `https://gateway.pinata.cloud/ipfs` |
| `NEXT_PUBLIC_CONTRACT_ADDRESS` | client | Deployed contract address; the UI warns when unset |
| `NEXT_PUBLIC_CHAIN_ID` | client | Default `11155111` (Sepolia); `31337` switches to local Anvil |
| `NEXT_PUBLIC_RPC_URL` | client | Custom RPC; leave empty for the public node |

> **Hard rule**: `AI_IMAGE_API_KEY`, `AI_CHAT_API_KEY` and `PINATA_JWT` must never get a `NEXT_PUBLIC_` prefix and must never appear in any `"use client"` component.

```bash
bash scripts/dev.sh   # http://localhost:3000 (recommended entry point on WSL / Linux)
npm run typecheck     # tsc --noEmit
```

`scripts/dev.sh` picks a working Linux `node` and hands the `HTTPS_PROXY` from `.env.local` to Node's built-in `fetch` before starting (see the next section). If your network needs no proxy, plain `npm run dev` works the same.

#### 4. Local Network & Proxy (common pitfall in mainland China)

Node's built-in `fetch` **does not read** `HTTP_PROXY` / `HTTPS_PROXY`, so the classic symptom is `curl` working while the page reports `fetch failed` or `The operation was aborted due to timeout`. The switch must be enabled **at process start** via `--use-env-proxy` (or `NODE_USE_ENV_PROXY=1`); by the time Next reads `.env.local` it is already too late.

The easy path is to put the proxy in `.env.local` and use the bundled launcher, which reads it before starting Node:

```bash
# .env.local
HTTPS_PROXY=http://127.0.0.1:7890
HTTP_PROXY=http://127.0.0.1:7890
```

```bash
bash scripts/dev.sh
```

If no proxy is found in `.env.local`, the script probes common local ports (7890 / 7891 / 10809 / 1080) and uses the first one that responds.

To control it manually (e.g. with `npm run dev`):

```bash
export HTTPS_PROXY=http://127.0.0.1:7890   # replace with your proxy port
export HTTP_PROXY="$HTTPS_PROXY"
export NODE_USE_ENV_PROXY=1
npm run dev
```

PowerShell:

```powershell
$env:HTTPS_PROXY="http://127.0.0.1:7890"; $env:HTTP_PROXY=$env:HTTPS_PROXY; $env:NODE_USE_ENV_PROXY="1"; npm run dev
```

> No appetite for proxy setup? In the page's "Model Settings" pick a vendor your network can reach directly (chat and image vendors are configured separately), or simply enter your own key.

### Deployment

#### Deploy the Contract

```bash
cd contracts
export SEPOLIA_RPC_URL="https://sepolia.infura.io/v3/<key>"
export PRIVATE_KEY="0x..."          # local signing only, never commit
export MAX_SUPPLY=1000
export MINT_PRICE_WEI=1000000000000000   # 0.001 ether
forge script script/DeployChatMint.s.sol:DeployChatMintScript \
  --rpc-url $SEPOLIA_RPC_URL \
  --private-key $PRIVATE_KEY \
  --broadcast
```

Put the printed address into the frontend's `NEXT_PUBLIC_CONTRACT_ADDRESS`.

**Local development** (no real chain):

```bash
anvil                                # terminal A
forge script script/DeployChatMint.s.sol:DeployChatMintScript \
  --rpc-url http://127.0.0.1:8545 \
  --broadcast --private-key <anvil private key>   # terminal B
```

Set `NEXT_PUBLIC_CHAIN_ID` to `31337` in the frontend.

#### Cloudflare Workers (current production setup)

Live: https://chatmint.jackbean2134.workers.dev

The four API routes rely on `node:crypto` and `Buffer` and must run on the Node runtime, so the project uses **OpenNext (`@opennextjs/cloudflare` 1.15.1) + `nodejs_compat`** rather than `next-on-pages`.

```bash
cd frontend
npm install
npx wrangler login

# 1) Sensitive config goes into Secrets, never into the repo
npx wrangler secret put AI_IMAGE_API_KEY
npx wrangler secret put AI_CHAT_API_KEY
npx wrangler secret put PINATA_JWT

# 2) Build (NEXT_PUBLIC_* from .env.local are inlined into the bundle at build time)
npm run cf:build

# 3) Move .env.local away before deploying: if it contains HTTP_PROXY/HTTPS_PROXY,
#    wrangler uses them to reach the Cloudflare API and fails with "fetch failed"
#    when the proxy is not running
mv .env.local .env.build
npm run cf:deploy
mv .env.build .env.local
```

Non-sensitive values (image/chat API URLs, model names, contract address, chain ID) live in `wrangler.jsonc` under `vars`. Full notes and pitfalls: [`frontend/DEPLOY.md`](frontend/DEPLOY.md).

> Version constraint: `@opennextjs/cloudflare` 1.16+ supports Next 15.5+ only; this project is pinned to Next 14.2.x, so keep 1.15.1.
> Access to `*.workers.dev` is unreliable from mainland China; bind a custom domain in Cloudflare if the audience is there.

#### Vercel

The repo root has no `package.json`, so when importing to Vercel **Root Directory must be set to `frontend`**, otherwise the build fails.

### Tests

`contracts/test/ChatMintNFT.t.sol` contains 10 cases:

| Case | Coverage |
| --- | --- |
| `test_InitialState` | Initial supply, price, limits and owner |
| `test_ConstructorValidation` | Invalid constructor args (zero cap, free quota above wallet limit, zero treasury) |
| `test_FreeFirstMintAndPaidSubsequentMints` | First mint free, later ones paid, wrong amount rejected |
| `test_PerWalletLimitIsCumulativeAcrossTransfers` | Wallet limit is not reset after transferring NFTs out |
| `test_MaxSupplyEnforcement` | Reverts once `MAX_SUPPLY` is reached |
| `test_EmptyAndDuplicateURIRejected` | Empty and duplicate URIs both rejected |
| `test_PauseBlocksMintOnlyNotTransfers` | Pause blocks minting only |
| `test_ReentrancyBlockedOnMint` | Malicious minter reentering from the callback is blocked |
| `test_AdminControlsAndOwnable2Step` | Admin access control and two-step transfer |
| `test_Withdraw` | Withdraw to `treasury`; reverts when balance is zero |

The frontend has 8 `node --test` cases under `frontend/tests/`, covering HMAC discard tokens, BYOK allowlist validation, image-response normalization and on-chain event chunking.

CI runs on every push and PR:

- Contracts: `forge fmt --check`, `forge build --sizes`, `forge test -vvv`
- Frontend: `npm ci`, `npm run typecheck`, `npm test`

### Security Design

1. **CEI + `nonReentrant`**: `mint` updates `_nextTokenId`, `mintedCount` and `_usedURIs` before calling `_safeMint`, so callback reentrancy cannot bypass the free quota or wallet limit.
2. **URI deduplication**: `_usedURIs` stores `keccak256(uri)`; one piece of metadata maps to exactly one token.
3. **Exact payment check**: `msg.value` must equal `mintCostFor(msg.sender)`; over- and under-payment both revert — no "overpay and lose the change".
4. **Pre-flight checks**: before signing, the frontend re-reads four on-chain values via `multicall`, aborts and asks for confirmation if price or quota moved, then simulates once with `simulateContract`.
5. **Secret isolation**: image-generation and Pinata credentials are only read in Route Handlers; the client only talks to the project's own API routes.
6. **Authenticated storage cleanup**: when the user discards or regenerates, the frontend calls `/api/discard-artwork` with an HMAC-SHA256 time-limited token issued by the server, bound to the target CID (verified with `timingSafeEqual`). The call is guarded by `stage !== "minted"`, so minted artwork is never reclaimed. Note that a failed metadata pin is not rolled back automatically; it is only cleaned up when the user regenerates.
7. **Immutable withdrawal destination**: `withdraw` only ever pays `treasury`, and is `onlyOwner + nonReentrant`; no arbitrary recipient can be supplied.
8. **SSRF protection**: BYOK `endpoint` values must match the https allowlist.

### Known Limitations

- Image generation and IPFS pinning depend on third-party providers: chat and image vendors support presets and bring-your-own-key, but Pinata still only accepts the deployer's JWT.
- Volcengine Ark returns CDN links by default on the domain `ark-acg-cn-beijing.tos-cn-beijing.volces.com`, which is unreachable from some networks in China. The code requests `b64_json` first for vendors that support it to skip the download, and falls back to requesting base64 once more when only a URL came back. Images that still cannot be fetched are displayed but cannot be minted.
- A Volcengine Ark account must enable the corresponding Seedream model in the console first; otherwise the API returns `ModelNotOpen`.
- The prompt assistant only keeps the last 8 messages; long conversations lose earlier context.
- The contract has only been tested on testnet and is unaudited — do not use it with real funds on mainnet.
- CI covers the contracts plus frontend typecheck and unit tests; `next build` still runs locally or on the deployment platform.
- `gateway.pinata.cloud` is unstable in some regions and previews may load slowly; a self-hosted gateway is recommended.

### License

Contract source code is MIT licensed (see the SPDX headers in each file).