#!/usr/bin/env bash
# Aziya Web Shell 冒烟测试
# ---------------------------------------------------------------------------
# 起一个临时容器，逐项验证静态资源和接口语义。CI 和本地都能跑。
#
# 用法：
#   bash docker/smoke-test.sh <image> [port]
# 例：
#   bash docker/smoke-test.sh aziya-web:smoke
#   bash docker/smoke-test.sh ghcr.io/icesysoar/aziya-frontend:0.1.14 18081

set -euo pipefail

IMAGE="${1:?用法: smoke-test.sh <image> [port]}"
PORT="${2:-18080}"
NAME="aziya-smoke-$$"
BODY_FILE="$(mktemp)"
FAIL=0

cleanup() {
  docker rm -f "$NAME" >/dev/null 2>&1 || true
  rm -f "$BODY_FILE"
}
trap cleanup EXIT

echo "== 启动容器 $NAME（$IMAGE）=="
docker run -d --name "$NAME" -p "127.0.0.1:${PORT}:80" "$IMAGE" >/dev/null

echo "== 等待就绪 =="
READY=0
for _ in $(seq 1 30); do
  if curl -fsS "http://127.0.0.1:${PORT}/healthz" >/dev/null 2>&1; then
    READY=1
    break
  fi
  sleep 1
done
if [ "$READY" -ne 1 ]; then
  echo "FAIL: 容器 30 秒内没有就绪"
  docker logs "$NAME" || true
  exit 1
fi

check() {
  local desc="$1" path="$2" want_code="$3" want_body="${4:-}"
  local code
  code="$(curl -sS -o "$BODY_FILE" -w '%{http_code}' "http://127.0.0.1:${PORT}${path}" || true)"
  if [ "$code" != "$want_code" ]; then
    echo "FAIL: $desc -> HTTP $code（期望 $want_code）"
    FAIL=1
    return
  fi
  if [ -n "$want_body" ] && ! grep -q "$want_body" "$BODY_FILE"; then
    echo "FAIL: $desc -> 响应里没有 '$want_body'"
    FAIL=1
    return
  fi
  echo "PASS: $desc（HTTP $code）"
}

check "首页"                "/"                  200 "<title>"
check "健康检查"            "/healthz"           200 "ok"
check "运行时配置"          "/web-config.js"     200 "__ICESY_CONFIG__"
check "空包列表"            "/api/node-packages" 200 '"packages":\[\]'
check "后端接口显式 404"    "/api/anything"      404 "no backend"
check "WebSocket 端点 404"  "/ws/x"              404 ""

echo "== 容器架构 =="
docker exec "$NAME" uname -m

if [ "$FAIL" -ne 0 ]; then
  echo "== 冒烟测试失败，容器日志 =="
  docker logs "$NAME" || true
  exit 1
fi

echo "== 冒烟测试全部通过 =="