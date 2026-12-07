#!/usr/bin/env bash
# Inicia o painel TradePulse em http://127.0.0.1:5173 (so le o backend local).
set -euo pipefail
cd "$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/frontend"
[ -d node_modules ] || npm ci
exec npm run dev
