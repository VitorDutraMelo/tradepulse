#!/usr/bin/env bash
# Inicia o backend TradePulse local (127.0.0.1, somente PRACTICE, sem ordens).
# Nunca le, pede, grava ou imprime credenciais.
set -euo pipefail
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
data="${XDG_DATA_HOME:-$HOME/.local/share}/tradepulse"

export QUANT_ENGINE_PYTHON="${QUANT_ENGINE_PYTHON:-$root/quant-engine/.venv/bin/python}"
export HISTORY_DB_PATH="${HISTORY_DB_PATH:-$data/history/tradepulse.sqlite}"
export BACKTEST_DB_PATH="${BACKTEST_DB_PATH:-$data/backtest/backtest.sqlite}"
export COLLECTION_DIR="${COLLECTION_DIR:-$data/collect}"
mkdir -p "$(dirname "$HISTORY_DB_PATH")" "$(dirname "$BACKTEST_DB_PATH")"

command -v node >/dev/null || { echo "Node.js nao encontrado." >&2; exit 1; }
[ -x "$QUANT_ENGINE_PYTHON" ] || echo "AVISO: Python do quant-engine nao encontrado ($QUANT_ENGINE_PYTHON)." >&2

cd "$root/backend"
[ -d node_modules ] || npm ci
echo "TradePulse backend -> http://127.0.0.1:3001 (PRACTICE apenas, sem ordens)"
echo "Diagnostico: http://127.0.0.1:3001/api/v1/diagnostics (Ctrl+C para parar)"
exec npm run dev
