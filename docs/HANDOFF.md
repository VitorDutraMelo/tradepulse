# Handoff — continuidade do desenvolvimento

_Atualizado em 28/11/2026, após a publicação de A.5 + A.6._

## Onde o projeto está

| Item | Valor |
|---|---|
| Repositório | `VitorDutraMelo/tradepulse` |
| Branch de desenvolvimento | `feat/tradepulse-v2-frontend` |
| Último bloco entregue | **A.5 + A.6** (ciclo de vida dos sinais e integração completa do frontend) |
| Checkpoints anteriores | `0bde55a` (A.3 + A.4), `9c0107c` (A.1 + A.2) |
| Estado | Publicado; **aguardando revisão da engenharia**. Não iniciar o A.7 antes dela |
| Próximo ponto exato | Revisão de A.5/A.6 → validação real de 60 min (TESTING.md) → A.7 |

Relatórios: [A1-A2](reports/A1-A2-RELATORIO.md), [A3-A4](reports/A3-A4-RELATORIO.md), [A5-A6](reports/A5-A6-RELATORIO.md).
Estado detalhado: [PROJECT_STATUS.md](PROJECT_STATUS.md). Roadmap oficial: [ROADMAP.md](ROADMAP.md).

## Números atuais

| Medida | Valor |
|---|---|
| Testes Python | 344/344, ruff limpo |
| Testes backend | 117/117 (inclui a integração Node ↔ Python) |
| Testes frontend | 40/40 (Vitest, inclui integração frontend ↔ backend real) |
| Total automatizado | 501 |
| Implementação | 17 / 22 ≈ 77% |
| Validação real | ≈ 5–10% |
| Validação estatística | 0% |

## Mapa rápido do código

| Área | Arquivo |
|---|---|
| Ciclo de vida (estados, identidade, persistência, avaliação) | `backend/src/modules/iq-gateway/signal-lifecycle.ts` |
| Agendador, fases, publicação, view `/live` | `backend/src/modules/iq-gateway/live-analysis.service.ts` |
| Rotas `/live`, `/lifecycle`, `/status` | `backend/src/modules/iq-gateway/iq-gateway.router.ts` |
| Motor M5 / contexto M15 | `quant-engine/app/cli/get_iq_option_demo_m5_signal.py`, `iq_option_demo_m15_context.py` |
| Estratégia M1 | `quant-engine/app/strategies/iq_option_trend_strategy.py` |
| Regras de exibição | `frontend/src/presentation.ts` |
| Cartão do mercado | `frontend/src/components/MarketPanel.tsx` |
| Gráfico | `frontend/src/components/charts/CandlestickChart.tsx` |
| Service worker | `frontend/public/sw.js` |

## Pendências imediatas

1. **Revisão da engenharia** do relatório A.5/A.6.
2. **Validação real consolidada A.1–A.6** pelo proprietário (60 min, Windows): [TESTING.md](TESTING.md). Enviar `live-validation-*.md/.json`, `publications.jsonl`, `lifecycle.jsonl` e anotações. Nenhum relatório real existe ainda.
3. **Decisões:** N.1 (regra financeira de entrada/avaliação), N.8 (regras M5/M15), N.10 (ativos M5), N.13 (acesso remoto), N.17 (ratificar o gráfico M5 nativo), N.7 (SQLite, no A.7).

## Próximo bloco proposto (somente após aprovação)

**A.7 — Histórico e avaliação:** liquidar automaticamente os registros `AWAITING_EVALUATION` com o candle de
entrada (o contrato `evaluate()` já existe e é testado), SQLite a partir do log de eventos, unificar o
`tracking` legado do M1, rotação do log, estatísticas básicas com tamanho de amostra e intervalo de confiança.

## Ambiente para uma nova sessão do Claude

- Python 3.14 (`uv python install 3.14`; `pip install -e ".[dev]"` em `quant-engine/`). TA-Lib e numpy são opcionais.
- `npm ci` em `backend/` e `frontend/`.
- Teste de integração do backend: `quant-engine/.venv` precisa existir (link para o venv; não versionar).
- Verificação visual: `npx tsx src/server.ts` no backend (sem credenciais = estado honesto "credenciais ausentes") e `npx vite` no frontend; Playwright está disponível em ambientes de nuvem.
- Push: `git -c push.negotiate=true push -u origin feat/tradepulse-v2-frontend`.

## Histórico de publicação

| Data | Commits | Observação |
|---|---|---|
| 26/11/2026 | até `9c0107c` | A.1 + A.2 |
| 28/11/2026 | `0d63246` … `0bde55a` | A.3 + A.4 (o primeiro push falhou com 403 e foi publicado depois que o GitHub foi conectado) |
| 28/11/2026 | `f5c3ca3`, `542ca48`, `36b22da` e os commits de documentação | A.5 + A.6 |
