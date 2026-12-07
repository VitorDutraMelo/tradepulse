#!/usr/bin/env bash
# Smoke test contra o backend local ja em execucao. Nao conecta a IQ Option.
set -euo pipefail
export SMOKE_BASE_URL="${1:-${SMOKE_BASE_URL:-http://127.0.0.1:3001}}"
cd "$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/backend"
exec npm run smoke
