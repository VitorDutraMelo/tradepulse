# Handoff — continuidade do desenvolvimento

_Atualizado em 28/11/2026, após a publicação de A.3 + A.4._

## Onde o projeto está

| Item | Valor |
|---|---|
| Repositório | `VitorDutraMelo/tradepulse` |
| Branch de desenvolvimento | `feat/tradepulse-v2-frontend` |
| Último bloco entregue | **A.3 + A.4** (integridade matemática M5 e contexto M15) |
| Checkpoint anterior | `9c0107c` (A.1 + A.2) |
| Estado | Publicado; **aguardando revisão da engenharia**. Não iniciar o próximo bloco antes dela |

Relatórios: [reports/A1-A2-RELATORIO.md](reports/A1-A2-RELATORIO.md), [reports/A3-A4-RELATORIO.md](reports/A3-A4-RELATORIO.md).
Estado detalhado: [PROJECT_STATUS.md](PROJECT_STATUS.md). Roadmap oficial e divergência de numeração: [ROADMAP.md](ROADMAP.md).

## Números atuais

| Medida | Valor |
|---|---|
| Testes Python | 334/334, ruff limpo |
| Testes backend | 75/75 (inclui a integração Node ↔ Python) |
| Frontend | typecheck e build aprovados (sem testes automatizados) |
| Implementação | 16,5 / 22 ≈ 75% |
| Validação real | ≈ 5–10% |
| Validação estatística | 0% |

## O que A.3/A.4 mudou (resumo)

- M5 e M15 leem 999 velas; os indicadores usam só a janela contígua mais recente (mínimo de 250). A semente da EMA 200 pesa 0,034% em vez de 55% (ADR-0007).
- O M15 só usa velas fechadas até o fechamento da vela M5 de referência (ADR-0008).
- Decisões M5 com `waitCategory`, `failedConditions` e `actionBlock`; o M15 informa `neutralCause`.
- Indicadores validados contra TA-Lib e formas fechadas; o M5 usa os módulos comuns.
- Nenhuma regra estratégica alterada (provado contra a cópia congelada de `9c0107c`).

## Pendências imediatas

1. **Revisão da engenharia** do relatório A.3/A.4.
2. **Homologação real pelo proprietário:** `cd backend` e `npm run validate:live -- --minutes 60 --pairs EURUSD-OTC:1m,GBPUSD-OTC:1m,GBPUSD-OTC:5m`. Os relatórios ficam em `backend/data/validation/` (fora do Git) e precisam ser enviados ao Claude. Mede latência, logins, causas reais de WAIT e o custo de ler 999 velas.
3. **Decisões da engenharia:** N.8 (regras M5/M15: exigir EMA convergida com 661 velas? ratificar a contiguidade só na janela usada? ADX/ATR? inclinação M15), N.1, N.7, N.10, N.13.

## Próximo bloco proposto (somente após aprovação)

A.7 — Histórico e avaliação (WAIT registrado com causas, versão da estratégia, EXPIRED/NOT_EVALUABLE, liquidação autônoma, SQLite).

## Ambiente para uma nova sessão do Claude

- Python 3.14 (`uv python install 3.14`; `pip install -e ".[dev]"` em `quant-engine/`). TA-Lib e numpy são opcionais (regenerar fixtures e teste de comparação ao vivo).
- `npm ci` em `backend/` e `frontend/`.
- Para o teste de integração do backend, `quant-engine/.venv` precisa existir (pode ser um link para o venv). Não versionar esse link.
- Push: `git -c push.negotiate=true push -u origin feat/tradepulse-v2-frontend`.

## Histórico de publicação

| Data | Commits | Observação |
|---|---|---|
| 26/11/2026 | até `9c0107c` | A.1 + A.2 |
| 28/11/2026 | `0d63246`, `edaa264`, `f2cfcbe`, `d91e306`, `9a15e81` e o commit deste handoff | A.3 + A.4. O primeiro push falhou com HTTP 403 (integração GitHub sem acesso de escrita) e foi publicado depois que o proprietário conectou o GitHub. O bundle de contingência foi preservado fora do repositório |
