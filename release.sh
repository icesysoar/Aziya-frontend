#!/usr/bin/env bash
# Aziya release entry (all targets: Windows + Linux + Docker)
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT"
exec node scripts/release/release.mjs "$@"
