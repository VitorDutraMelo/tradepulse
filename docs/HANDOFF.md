# Handoff — continuidade do desenvolvimento

_Atualizado em 28/11/2026, após a publicação do A.7._

## Onde o projeto está

| Item | Valor |
|---|---|
| Repositório | `VitorDutraMelo/tradepulse` |
| Branch de desenvolvimento | `feat/tradepulse-v2-frontend` |
| Último bloco entregue | **A.7** (histórico e avaliação) |
| Checkpoints anteriores | `56b321c` (A.5 + A.6, aceitos provisoriamente), `0bde55a` (A.3 + A.4), `9c0107c` (A.1 + A.2) |
| Estado | A.7 publicado em `4f0e8d7`. **Revisão do A.7 feita em 01/12/2026, com correções ainda não commitadas** (aguardando autorização do proprietário). Relatório: [A7-REVISAO.md](reports/A7-REVISAO.md) |
| Próximo ponto exato | A.8.1 + A.8.2 implementados **sem commit** (aguardando autorização) → revisão → A.8.3 só com nova autorização expressa (coleta real com `--i-authorize-real-iq-option-read` e backtest com `--i-authorize-real-backtest`). Documentação: [BACKTEST.md](BACKTEST.md) |

Relatórios: [A1-A2](reports/A1-A2-RELATORIO.md), [A3-A4](reports/A3-A4-RELATORIO.md), [A5-A6](reports/A5-A6-RELATORIO.md), [A7](reports/A7-RELATORIO.md).
Estado detalhado: [PROJECT_STATUS.md](PROJECT_STATUS.md). Roadmap oficial: [ROADMAP.md](ROADMAP.md).

## Números atuais

| Medida | Valor |
|---|---|
| Testes Python | 344/344, ruff limpo |
| Testes backend | 198/198 após a revisão (inclui a integração Node ↔ Python) |
| Testes frontend | 50/50 (inclui integração frontend ↔ backend real com SQLite) |
| Total automatizado | 592 após a revisão (578 no commit `4f0e8d7`) |
| Implementação | 18,5 / 22 ≈ 84% |
| Validação real | ≈ 5–10% |
| Validação estatística | 0% |

## Mapa rápido do código

| Área | Arquivo |
|---|---|
| Ciclo de vida (estados, identidade, avaliação) | `backend/src/modules/iq-gateway/signal-lifecycle.ts` |
| Metodologia experimental | `backend/src/modules/iq-gateway/evaluation-methodology.ts` |
| Banco, migrações, transações | `backend/src/modules/history/database.ts`, `migrations.ts` |
| Persistência do ciclo de vida | `backend/src/modules/history/sqlite-lifecycle-store.ts` |
| Liquidação automática | `backend/src/modules/history/settlement.service.ts` |
| Consultas, métricas, exportação | `backend/src/modules/history/history-queries.ts`, `history.router.ts` |
| Importação do JSONL do A.5 | `backend/src/modules/history/jsonl-import.ts` |
| Agendador e view `/live` | `backend/src/modules/iq-gateway/live-analysis.service.ts` |
| Inicialização (migração → importação → carga → liquidação) | `backend/src/server.ts` |
| Regras de exibição | `frontend/src/presentation.ts` |
| Telas | `frontend/src/components/MarketPanel.tsx`, `HistoryView.tsx`, `MetricsView.tsx` |

## Pendências imediatas

1. **Revisão da engenharia** do relatório A.7.
2. **Validação real consolidada A.1–A.7** (60 min, Windows, Node 24): [TESTING.md](TESTING.md). Nenhum dado real existe ainda.
3. **Decisões:** N.1 (regra financeira definitiva; a metodologia atual é experimental), N.8, N.10, N.13; destino dos registros legados do Python (WIN/LOSS) no A.8; empate no denominador (provisório).

## Próximo bloco proposto (somente após aprovação)

**A.8 — Backtesting e validação estatística**, a partir da exportação do A.7: separação cronológica, amostra mínima,
comparação M1 × M5 × referências ingênuas (ex.: sempre CALL, aleatório), testes de hipótese e controle de múltiplas comparações.

## Ambiente para uma nova sessão do Claude

- Python 3.14 (`uv python install 3.14`; `pip install -e ".[dev]"` em `quant-engine/`). TA-Lib e numpy são opcionais.
- Node ≥ 22.16 (`node:sqlite`). `npm ci` em `backend/` e `frontend/`.
- Teste de integração do backend: `quant-engine/.venv` precisa existir (link para o venv; não versionar).
- Fumaça do servidor: `HISTORY_DB_PATH=<arquivo temporário> SETTLEMENT_MODE=off npx tsx src/server.ts` no backend; sem credenciais o estado é "credenciais ausentes".
- Push: `git -c push.negotiate=true push -u origin feat/tradepulse-v2-frontend`.

## Histórico de publicação

| Data | Commits | Observação |
|---|---|---|
| 26/11/2026 | até `9c0107c` | A.1 + A.2 |
| 28/11/2026 | `0d63246` … `0bde55a` | A.3 + A.4 |
| 28/11/2026 | `f5c3ca3` … `56b321c` | A.5 + A.6 |
| 28/11/2026 | `80f1a5d`, `8d61ce9` e os commits de documentação | A.7 |
