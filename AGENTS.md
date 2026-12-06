# ChatMint 项目开发约定 (AGENTS.md)

本项目为 ChatMint，所有开发与代理协作均需遵守以下目录结构、技术栈与安全规范。

## 1. 目录结构与技术栈

- **智能合约 (`contracts/`)**
  - 技术栈：`Solidity ^0.8.20` + `Foundry` + `OpenZeppelin`
  - 所有合约源码、部署脚本、测试及 Foundry 配置均归属 `contracts/` 目录。
  - 开发与校验命令均应在 `contracts/` 下执行（如 `forge build`、`forge test`、`forge fmt`）。
  - 优先复用 OpenZeppelin 标准合约与安全库，避免自行重写基础标准实现。

- **前端应用 (`frontend/`)**
  - 技术栈：`Next.js` (App Router) + `TypeScript` + `Wagmi v2` + `Viem`
  - 使用 App Router（`app/` 目录）组织页面与服务端路由，开启严格 TypeScript 类型检查。
  - 链上交互统一通过 `Wagmi v2` 与 `Viem` 实现，不在客户端混用其他 Web3 SDK。

## 2. 安全与密钥管理红线（必须严格遵守）

- **服务端隔离原则**：所有 **AI 生图 API Key** 与 **Pinata JWT** 只能存放并在 **Next.js 服务端 Route Handler**（如 `frontend/app/api/**/route.ts`）中读取与使用。
- **严禁暴露给客户端**：
  - 严禁为上述敏感凭据添加 `NEXT_PUBLIC_` 前缀。
  - 严禁在客户端组件（`'use client'`）、浏览器端请求、前端状态或构建产物中引用、透传或返回任何 AI 生图 Key 或 Pinata JWT。
  - 前端仅允许调用项目自身的 Next.js 服务端 API 路由来触发 AI 生图与 Pinata 上传流程。
- **版本控制**：敏感环境变量仅保存在本地 `.env*` 文件（且已在 `.gitignore` 中忽略），严禁硬编码或提交至仓库。

## 3. 协作与变更规范

- 修改合约或前端代码前，先确认目标路径符合 `contracts/` 与 `frontend/` 的边界划分。
- 涉及密钥、环境变量或 API 路由的改动，提交前必须核查不存在向客户端泄露敏感信息的路径。
