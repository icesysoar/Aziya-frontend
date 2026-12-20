#!/usr/bin/env bash
# Aziya Docker 版一键发版脚本
# ---------------------------------------------------------------------------
# 用途：在本地（NAS）构建前端 dist，打包成 Release 资产，创建 Docker 专用
#       Release（tag: docker-v<version>），由 GitHub Actions 自动构建镜像。
#
# 用法：
#   export GITHUB_TOKEN=ghp_xxx        # 需要 repo + workflow 权限
#   ./docker/release-docker.sh 0.1.14
#
# 说明：
#   - 版本号默认取 package.json，也可显式传参
#   - 需要 Node 22+（构建前端）
#   - 用 PAT 创建 Release 才会触发 workflow；GITHUB_TOKEN 创建的事件会被吞
# ---------------------------------------------------------------------------
set -euo pipefail

REPO="${REPO:-icesysoar/Aziya-frontend}"
VERSION="${1:-}"
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

if [ -z "${GITHUB_TOKEN:-}" ]; then
  echo "错误：请先 export GITHUB_TOKEN=ghp_xxx（需要 repo + workflow 权限）" >&2
  exit 1
fi

if [ -z "$VERSION" ]; then
  VERSION="$(node -p "require('./package.json').version")"
fi
if ! printf '%s' "$VERSION" | grep -Eq '^[0-9]+\.[0-9]+\.[0-9]+$'; then
  echo "错误：版本号 '$VERSION' 不是三段式 semver" >&2
  exit 1
fi

TAG="docker-v${VERSION}"
ASSET="aziya-dist-${VERSION}.tar.gz"

echo "==> 版本：${VERSION}（tag: ${TAG}）"

echo "==> 构建前端 dist"
rm -rf dist
node src/sys-build-frontend.mjs

echo "==> 注入 web-config.js 引用"
node - <<'NODE'
const fs = require('fs')
const file = 'dist/index.html'
let html = fs.readFileSync(file, 'utf8')
if (!html.includes('web-config.js')) {
  if (!html.includes('<script type="module"')) {
    throw new Error('index.html 里找不到 <script type="module">')
  }
  html = html.replace(
    '<script type="module"',
    '<script src="./web-config.js"></script>\n    <script type="module"'
  )
  fs.writeFileSync(file, html)
  console.log('已注入')
} else {
  console.log('已存在，跳过')
}
NODE

if [ ! -f dist/web-config.js ]; then
  cp docker/web-config.js dist/web-config.js
fi

echo "==> 打包 ${ASSET}"
rm -f "$ASSET"
tar czf "$ASSET" dist
ls -lh "$ASSET"

echo "==> 创建/更新 Release ${TAG}"
API="https://api.github.com/repos/${REPO}"
AUTH=(-H "Authorization: Bearer ${GITHUB_TOKEN}" -H "Accept: application/vnd.github+json")

RELEASE_ID="$(curl -s "${AUTH[@]}" "${API}/releases/tags/${TAG}" | python3 -c 'import sys,json;d=json.load(sys.stdin);print(d.get("id",""))' 2>/dev/null || true)"

if [ -z "$RELEASE_ID" ]; then
  echo "    创建新 Release"
  BODY="$(python3 -c 'import json,sys;print(json.dumps({"tag_name":sys.argv[1],"name":"Aziya Docker "+sys.argv[2],"body":"Docker 版独立发版，资产为前端构建产物 dist。","draft":False,"prerelease":False}))' "$TAG" "$VERSION")"
  RELEASE_ID="$(curl -s -X POST "${AUTH[@]}" -d "$BODY" "${API}/releases" | python3 -c 'import sys,json;d=json.load(sys.stdin);print(d.get("id",""))')"
  if [ -z "$RELEASE_ID" ]; then
    echo "错误：创建 Release 失败" >&2
    exit 1
  fi
else
  echo "    Release 已存在（id=${RELEASE_ID}），复用"
fi

echo "==> 上传资产 ${ASSET}"
# 先删同名旧资产，避免重复
OLD_ID="$(curl -s "${AUTH[@]}" "${API}/releases/${RELEASE_ID}/assets" | python3 -c 'import sys,json,os;d=json.load(sys.stdin);print(next((a["id"] for a in d if a["name"]==os.environ["ASSET"]),""))' ASSET="$ASSET" 2>/dev/null || true)"
if [ -n "$OLD_ID" ]; then
  curl -s -X DELETE "${AUTH[@]}" "${API}/releases/assets/${OLD_ID}" >/dev/null
  echo "    已删除旧资产 ${OLD_ID}"
fi

UPLOAD_URL="https://uploads.github.com/repos/${REPO}/releases/${RELEASE_ID}/assets?name=${ASSET}"
curl -s -X POST "${AUTH[@]}" -H "Content-Type: application/gzip" --data-binary "@${ASSET}" "$UPLOAD_URL" \
  | python3 -c 'import sys,json;d=json.load(sys.stdin);print("    上传完成:",d.get("name"),d.get("size"),"bytes")'

echo ""
echo "完成。Release: https://github.com/${REPO}/releases/tag/${TAG}"
echo "GitHub Actions 会自动构建并推送镜像（linux/amd64 + linux/arm64）。"
echo "查看进度: https://github.com/${REPO}/actions/workflows/docker-publish.yml"