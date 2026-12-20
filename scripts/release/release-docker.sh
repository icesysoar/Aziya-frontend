#!/usr/bin/env bash
# Aziya release helper: Docker target only (reuses release assets to build multi-arch image)
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT"
exec node scripts/release/release.mjs --target=docker "$@"
