#!/usr/bin/env bash
# ChatMint 前端本地开发入口（WSL / Linux）。
#
# 做两件 `next dev` 自己做不到的事：
#   1. 找到能用的 Linux node（这个仓库的 node_modules 是在 Linux 侧装的）；
#   2. 把代理交给 Node 内置 fetch —— 它不读 HTTP_PROXY/HTTPS_PROXY，
#      必须在进程启动时加 --use-env-proxy，否则生图/对话全是 fetch failed。
#
# 用法：bash scripts/dev.sh            （默认 3000 端口）
#       bash scripts/dev.sh -p 3100    （其余参数原样透传给 next dev）
set -euo pipefail
cd "$(dirname "$0")/.."

# ---- 1) 找 node ----
NODE=""
while IFS= read -r candidate; do
  if [ -x "$candidate" ]; then
    NODE="$candidate"
    break
  fi
done < <(ls -d "$HOME"/.antigravity-ide-server/bin/*/node 2>/dev/null | sort -Vr)

if [ -z "$NODE" ] && command -v node >/dev/null 2>&1; then
  NODE="$(command -v node)"
fi

if [ -z "$NODE" ]; then
  echo "[dev] 没找到 Linux 版 node。请先在 WSL 里装 node，或用 IDE 自带的 node 启动。" >&2
  exit 1
fi

# ---- 2) 代理 ----
PROXY="${HTTPS_PROXY:-${HTTP_PROXY:-}}"
if [ -z "$PROXY" ] && [ -f .env.local ]; then
  PROXY="$(grep -E '^(HTTPS_PROXY|HTTP_PROXY)=' .env.local | head -1 | cut -d= -f2- | tr -d "\"' ")"
fi

ARGS=()
if [ -n "$PROXY" ]; then
  export HTTPS_PROXY="$PROXY"
  export HTTP_PROXY="$PROXY"
  export NODE_USE_ENV_PROXY=1
  export NO_PROXY="${NO_PROXY:-localhost,127.0.0.1,::1}"
  echo "[dev] 出站代理 $PROXY（Node 内置 fetch 已开启）"
  ARGS+=(--use-env-proxy)
else
  echo "[dev] 未配置代理；如果生图报 fetch failed，在 .env.local 里写 HTTPS_PROXY=http://127.0.0.1:7890"
fi

echo "[dev] node: $NODE"
exec "$NODE" "${ARGS[@]}" node_modules/next/dist/bin/next dev "$@"
