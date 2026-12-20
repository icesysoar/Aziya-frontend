#!/usr/bin/env bash
# Docker 版发版入口（转向统一发版脚本；默认随 Windows/Linux 一起触发，也可单独补 Docker）
# 用法：./docker/release-docker.sh [x.y.z] [--rebuild]
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
exec node scripts/release/release.mjs --target=docker "$@"
