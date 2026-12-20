#!/usr/bin/env bash
# Aziya release helper: Linux target only (AppImage + deb + latest-linux.yml)
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT"
exec node scripts/release/release.mjs --target=linux "$@"
