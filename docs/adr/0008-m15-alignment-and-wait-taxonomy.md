# ADR-0008 — Alinhamento M5 ↔ M15 e classificação das causas de WAIT

- **Data:** 28/11/2026 · **Estado:** Aceita (A.3/A.4) · **Bloco:** A.3/A.4

## Contexto

1. O M15 era lido depois do M5 e classificado pelo relógio da leitura. Se a leitura do M15
   acontecesse depois de uma fronteira de 15 minutos posterior ao fechamento da vela M5 de
   referência, o contexto podia usar uma vela M15 que **não existia** quando a vela M5 fechou
   (look-ahead), ou ficar `AWAITING_CONFIRMATION` por causa de uma vela que nem deveria ser usada.
2. Todo WAIT aparecia apenas como `actionability`. Um NEUTRAL do M15 por falta de histórico era
   contado como `M15_CONTEXT_NOT_ALIGNED`, igual a uma leitura de tendência contrária.

## Decisão

- `get_iq_option_demo_m15_context(reference_close_time=…)`: somente velas M15 com fechamento ≤ fechamento da vela M5 de referência são usadas. O fechamento M15 esperado é calculado a partir desse instante. O payload informa `alignment.discardedCandlesClosedAfterReference`.
- O M15 informa `neutralCause` (`DATA_INSUFFICIENT`, `DATA_NOT_CURRENT`, `CONDITIONS_NOT_MET`) e as condições individuais (`conditions`).
- Nova `actionability` `M15_CONTEXT_DATA_INSUFFICIENT` quando um candidato é bloqueado por um NEUTRAL causado por falta de dados.
- Toda decisão M5 recebe `waitCategory` e `failedConditions`:

| `waitCategory` | `actionability` |
|---|---|
| `DATA` | `DATA_INSUFFICIENT`, `M15_CONTEXT_DATA_INSUFFICIENT` |
| `TEMPORAL` | `DATA_NOT_CURRENT`, `M15_CONTEXT_NOT_CURRENT` |
| `STRATEGY_FILTER` | `NO_CANDIDATE`, `M15_CONTEXT_NOT_ALIGNED` |
| `DELIBERATE_BLOCK` | `NOT_ACTIONABLE_LATE` (candidato aprovado em todas as regras; `decision.action` fixo em WAIT, `actionBlock = EXPERIMENTAL_ENGINE_ACTION_FIXED_TO_WAIT`) |

## Consequências

- Nenhuma regra, limite ou texto de motivo foi alterado. A equivalência é provada por testes contra uma cópia congelada do código de `9c0107c`.
- Os campos novos são opcionais no contrato do backend: registros antigos continuam válidos.
- O `validate:live` passa a resumir `m5WaitCategories`, `m5FailedConditions` e `m15NeutralCauses`.
