#!/usr/bin/env bash
# Verificacao completa (CLAUDE.md). Nao conecta a IQ Option e nao usa credenciais.
# Uso: scripts/test-all.sh [--smoke]   (--smoke exige o backend ja em execucao)
set -uo pipefail
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
python="${QUANT_ENGINE_PYTHON:-$root/quant-engine/.venv/bin/python}"
export IQ_OPTION_CREDENTIAL_STORE=off
failed=0
summary=()

step() {
  local name="$1" dir="$2"; shift 2
  echo; echo "=== $name ==="
  if (cd "$root/$dir" && "$@"); then summary+=("  OK    $name"); else summary+=("  FALHA $name"); failed=1; fi
}

step "quant-engine pytest" quant-engine "$python" -m pytest -q
step "quant-engine ruff" quant-engine "$python" -m ruff check .
step "backend test" backend npm test
step "backend typecheck" backend npm run typecheck
step "backend build" backend npm run build
step "frontend test" frontend npm test
step "frontend typecheck" frontend npm run typecheck
step "frontend build" frontend npm run build
[ "${1:-}" = "--smoke" ] && step "smoke (backend em execucao)" backend npm run smoke

echo; echo "=== Resumo ==="; printf '%s\n' "${summary[@]}"
exit $failed
