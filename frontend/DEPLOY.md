# Cloudflare Workers 部署说明

线上地址：**https://chatmint.jackbean2134.workers.dev**

技术方案：Next.js 14 (App Router, nodejs runtime) → **OpenNext（`@opennextjs/cloudflare` 1.15.1）** → Cloudflare Workers。
不用 `next-on-pages`，因为 4 条 API 路由用了 `node:crypto`（HMAC 校验）与 `Buffer`，需要 Node 运行时；OpenNext + `nodejs_compat` 才能跑。

## 首次配置

```bash
npm install -D @opennextjs/cloudflare@1.15.1 wrangler
npx wrangler login
```

`@opennextjs/cloudflare` 1.16 及以上只支持 Next 15.5+，本项目锁 Next 14.2.x，所以固定用 1.15.1。

## 部署

```bash
# 1. 构建（构建阶段需要读到 .env.local 里的 NEXT_PUBLIC_* 变量，它们会被内联进产物）
npm run cf:build

# 2. 关键：把 .env.local 临时移开再部署
#    .env.local 里有 HTTP_PROXY/HTTPS_PROXY，wrangler 会把它们当成代理设置去连 Cloudflare API，
#    代理端口没开就会 "fetch failed"。移开后 .env.local 里的密钥也不会被当成明文变量上传。
mv .env.local .env.build

npm run cf:deploy

# 3. 部署完再改回来
mv .env.build .env.local
```

## 环境变量

`wrangler.jsonc` 的 `vars` 放非敏感项（模型名、接口 URL、合约地址、链 ID）。
敏感项用 secret，不进代码库：

```bash
npx wrangler secret put AI_IMAGE_API_KEY   # 火山方舟，需已开通 doubao-seedream 生图模型
npx wrangler secret put AI_CHAT_API_KEY    # DeepSeek
npx wrangler secret put PINATA_JWT
```

## 本地验证（不花钱、不依赖 workers.dev）

```bash
# .dev.vars 等同于 worker 的本地密钥文件，从 .env.local 复制（去掉 PROXY 两行）
npx wrangler dev --port 8787 --local
```

- `GET /` → 页面正常渲染
- `POST /api/chat` `{"messages":[{"role":"user","content":"赛博朋克机械猫"}]}`
- `POST /api/generate-artwork` `{"prompt":"...","name":"..."}`
- `POST /api/pin-metadata` `{"imageCID":"<上一步返回>","name":"...","prompt":"..."}`

## 已知坑

1. **国内直连打不开**：`*.workers.dev` 在国内被 DNS 污染（`polymarket-risk-dashboard.jackbean2134.workers.dev` 同样打不开）。要面向国内投递，建议绑一个自有域名（Cloudflare Zone + Custom Domain），workers.dev 只作备用。
2. **生图模型需开通**：火山方舟账号要先在控制台开通对应 seedream 模型，否则接口返回 `ModelNotOpen`。当前线上用的是已开通 `doubao-seedream-5-5-261028` 的账号。
3. Windows 下 OpenNext 会提示"不完全兼容 Windows"，实际构建/部署可用；如果遇到诡异问题，切到 WSL 里构建。
4. 免费套餐 Worker 打包体积上限 3 MiB（gzip），本次产物 838 KiB，没问题。