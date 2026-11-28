# Ciclo de vida dos sinais

> **Metodologia provisória e experimental.** Os parâmetros abaixo foram autorizados pela engenharia
> apenas para validação técnica. Nenhum resultado produzido com eles pode ser contabilizado como
> desempenho operacional comprovado. O TradePulse **nunca executa ordens**.

Implementação: `backend/src/modules/iq-gateway/signal-lifecycle.ts` (A.5), `live-analysis.service.ts`,
persistência SQLite e liquidação em `backend/src/modules/history/` (A.7). Decisões: [ADR-0009](adr/0009-signal-lifecycle-registry.md),
[ADR-0010](adr/0010-sqlite-history-node-sqlite.md), [ADR-0011](adr/0011-experimental-evaluation-and-settlement.md).
Metodologia de avaliação: [EVALUATION_METHODOLOGY.md](EVALUATION_METHODOLOGY.md). Armazenamento: [HISTORY_AND_PERSISTENCE.md](HISTORY_AND_PERSISTENCE.md).

## Linha do tempo (M5)

```
11:55 ─────────── 12:00 ─────────── 12:05 ─────────── 12:10
      candle de referência │ candle de entrada │
                           │◀─ tolerância 30 s │
                           ▲                   ▲
          fechamento = entrada teórica      expiração
                           │
                  publicação real (P)
```

| Conceito | Definição atual | Campo |
|---|---|---|
| Candle de referência | Último candle **fechado**, usado no cálculo | `timeline.candleOpenTime`, `candleCloseTime` |
| Coleta | Resposta da IQ recebida pelo worker | `timeline.dataReceivedAt` (`null` se indisponível) |
| Análise | Início e fim do cálculo no worker | `timeline.analysisStartedAt`, `analysisCompletedAt` |
| Publicação | Primeira vez que o backend disponibilizou a análise | `timeline.publishedAt` (congelado) |
| Entrada teórica | Fechamento do candle de referência. **Não é uma entrada realizada** | `timeline.theoreticalEntryTime` |
| Preço teórico | Fechamento do candle de referência | `prices.theoreticalReferencePrice` |
| Preço observado | Último preço do candle em formação lido junto com os dados, se a fonte informar | `prices.observedQuoteAtPublication` (`null` se ausente) |
| Expiração | Entrada + 1 candle | `timeline.theoreticalExpirationTime` |
| Avaliação | Momento da comparação teórica (A.7) | `timeline.evaluatedAt` |
| Atraso | `publicação − fechamento do candle de referência` | `timeliness.publicationDelayMs` |
| Tolerância | M1 10 s · M5 30 s (`SIGNAL_TOLERANCE_M1_MS`, `SIGNAL_TOLERANCE_M5_MS`), provisórias | `timeliness.toleranceMs` |

## Identidade única

`analysisId = <estratégia>@<versão>:<ATIVO>:<timeframe>:<abertura do candle em segundos>`, por exemplo
`m5-ema200-rsi14-macd-m15@0.1.0-experimental:GBPUSD-OTC:5m:1795694400`.

- O registro é **idempotente**: a primeira publicação de um id vence. Leituras repetidas, atualizações
  do frontend e reanálises do mesmo candle (inclusive depois de reiniciar o backend) devolvem o
  registro existente, sem alterar horário de publicação, atraso ou validade.
- Uma nova versão da estratégia gera outra identidade.

## Dois níveis de estado

### 1. Fase do agendador (`view.cycle.phase`): o que o backend está fazendo agora

| Fase | Significado |
|---|---|
| `NOT_STARTED` | Inscrição criada, nenhum ciclo ainda |
| `AWAITING_CANDLE_CLOSE` | Análise atual publicada; aguardando o próximo fechamento |
| `COLLECTING_AND_ANALYZING` | Requisição ao worker em andamento. Coleta e análise acontecem na **mesma** requisição do worker, por isso são uma única fase |
| `AWAITING_SOURCE_DATA` | A IQ ainda devolve o candle anterior; novas tentativas controladas |
| `SOURCE_DATA_NOT_PUBLISHED` | A IQ não publicou o candle até a fronteira seguinte; ciclo encerrado |
| `CONNECTION_FAILURE` | Erro `IQ_OPTION_*` ou `GATEWAY_*` e dados não atuais |
| `ANALYSIS_FAILURE` | Outro erro (ex.: `ENGINE_PAYLOAD_INVALID`) e dados não atuais |

### 2. Estado da análise (`lifecycle.state`): o que aconteceu com uma análise publicada

A **direção** (`direction`: CALL, PUT ou WAIT) é um campo separado do estado.

| Estado | Entrada | Avaliação (`evaluation.status`) |
|---|---|---|
| `WAIT_DATA_INSUFFICIENT` | WAIT com `waitCategory = DATA` | `NOT_APPLICABLE` |
| `WAIT_TEMPORAL` | WAIT com `waitCategory = TEMPORAL` | `NOT_APPLICABLE` |
| `WAIT_STRATEGY_FILTER` | WAIT com `waitCategory = STRATEGY_FILTER` | `NOT_APPLICABLE` |
| `WAIT_UNCLASSIFIED` | WAIT sem causa informada pelo motor | `NOT_APPLICABLE` |
| `CANDIDATE_PUBLISHED` | CALL/PUT publicado dentro da tolerância | `PENDING` |
| `CANDIDATE_LATE` | CALL/PUT publicado após a tolerância | `EXCLUDED_LATE` |
| `AWAITING_EVALUATION` | Candidato no prazo cuja expiração passou | `PENDING` |
| `EVALUATED` | Comparação teórica feita (A.7) | `THEORETICAL_RESULT` ou `UNAVAILABLE` |
| `EXPIRED` | Candidato atrasado cuja expiração passou | `EXCLUDED_LATE` |
| `INVALID` | Publicação inconsistente (ver abaixo) | `EXCLUDED_INVALID` |

Um candidato M5 aprovado em todas as regras, mas bloqueado pelo motor (`DELIBERATE_BLOCK`), entra
como `CANDIDATE_PUBLISHED` ou `CANDIDATE_LATE` com `waitCategory = DELIBERATE_BLOCK`. Ele continua
experimental e não operacional.

### Transições permitidas

```
CANDIDATE_PUBLISHED ──(expiração)──▶ AWAITING_EVALUATION ──▶ EVALUATED
        │                                    │
        └──────────────▶ INVALID ◀───────────┘
CANDIDATE_LATE ──(expiração)──▶ EXPIRED
        └──────▶ INVALID
WAIT_*, EVALUATED, EXPIRED, INVALID: terminais
```

Qualquer outra transição é rejeitada (`InvalidTransitionError`). O histórico (`history`) é somente de
acréscimo; uma transição datada antes da anterior é rejeitada. Nenhum dado da publicação é alterado
depois da criação, salvo o estado, o histórico, `evaluation` e `evaluatedAt`.

### Publicação inválida (`INVALID`)

- O candle de referência não cobre exatamente um timeframe.
- A publicação é anterior ao fechamento do candle.
- O candidato não tem preço de referência, a entrada não é o fechamento do candle (ADR-0003) ou a expiração não é posterior à entrada.

## Status exibido (`publication.signal.status`), recalculado a cada leitura

| Status | Condição | Exibição |
|---|---|---|
| `NOT_CURRENT` | O candle publicado não é o mais recente possível | Nenhuma ação exibida |
| `INVALID` | Registro `INVALID` | Nenhuma ação exibida |
| `WAIT` | A estratégia não encontrou condições | WAIT com a causa |
| `EXPIRED` | Agora ≥ expiração | Nenhuma ação exibida |
| `LATE_NOT_ACTIONABLE` | Atraso > tolerância (do **primeiro** registro) | Nenhuma ação exibida |
| `EXPERIMENTAL_CANDIDATE` | Atual, dentro da tolerância, antes da expiração | Direção com selo experimental |

`operational` é sempre `false`.

## Avaliação experimental (ativa desde o A.7)

| Campo | Significado |
|---|---|
| `methodologyVersion` | Versão da metodologia (`exp-close-to-close-1candle@1`); `null` antes da avaliação |
| `theoretical.outcome` | `FAVORABLE`, `UNFAVORABLE` ou `DRAW` (os nomes WIN/LOSS do A.5 foram substituídos) |
| `theoretical.settlementCandleCloseTime` | Fechamento do candle de entrada usado |
| `observed` | Sempre `{ available: false, reason: "NO_ORDER_IS_EVER_EXECUTED" }` |
| `countsAsExecutedOperation` | Sempre `false` |
| `includedInExperimentalStatistics` | `true` só para candidato no prazo com resultado teórico |
| `UNAVAILABLE` | O candle de liquidação não foi obtido: nenhum preço é inventado |
| `dataSource` | Origem do candle de liquidação |

A liquidação automática (`SettlementService`) roda em modo `experimental` por padrão e leva
`AWAITING_EVALUATION` a `EVALUATED`. `EVALUATED` exige uma avaliação; o candle precisa ser o candle de
entrada e estar fechado na expiração. Detalhes em [EVALUATION_METHODOLOGY.md](EVALUATION_METHODOLOGY.md).

## Persistência e reinício

- Desde o A.7 a fonte de verdade é o SQLite `backend/data/history/tradepulse.sqlite` (`HISTORY_DB_PATH`).
  Cada transição grava um evento imutável e a projeção do estado na mesma transação.
- O log JSON-lines do A.5 (`data/runtime/lifecycle.jsonl`) é importado uma única vez (idempotente) e não é mais escrito.
- Na inicialização: migrações → importação → registros pendentes e recentes carregados → liquidação retomada.
- Registros pendentes nunca são descartados da memória (o limite de 2.000 vale só para registros terminais).

## Avaliação dos resultados do M1 (legado)

O repositório Python do M1 continua liquidando WIN/LOSS/DRAW em `tracking` (horizonte de 1 candle). Esse
resultado legado não entra nas métricas do A.7. A unificação ou o descarte dele é uma decisão para o A.8.
