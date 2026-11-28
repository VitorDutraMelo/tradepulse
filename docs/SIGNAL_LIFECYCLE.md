# Ciclo de vida dos sinais

> **Metodologia provisória e experimental.** Os parâmetros abaixo foram autorizados pela engenharia
> apenas para validação técnica. Nenhum resultado produzido com eles pode ser contabilizado como
> desempenho operacional comprovado. O TradePulse **nunca executa ordens**.

Implementação: `backend/src/modules/iq-gateway/signal-lifecycle.ts` (A.5) e
`live-analysis.service.ts`. Decisão arquitetural: [ADR-0009](adr/0009-signal-lifecycle-registry.md).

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

## Avaliação experimental (contrato preparado para A.7)

| Campo | Significado |
|---|---|
| `theoretical` | Compara o preço teórico com o fechamento do **candle de entrada**: CALL ganha se subir, PUT se cair, igual = DRAW |
| `observed` | Sempre `{ available: false, reason: "NO_ORDER_IS_EVER_EXECUTED" }` |
| `countsAsExecutedOperation` | Sempre `false` |
| `includedInExperimentalStatistics` | `true` só para candidato no prazo com resultado teórico |
| `UNAVAILABLE` | O candle de liquidação não foi obtido: nenhum preço é inventado |

O método `evaluate()` existe e é testado, mas **o backend ainda não liquida automaticamente**: os
candidatos ficam em `AWAITING_EVALUATION` até o bloco A.7. A regra financeira definitiva continua pendente (N.1).

## Persistência e reinício

- Log de eventos JSON-lines `backend/data/runtime/lifecycle.jsonl` (`LIFECYCLE_STORE_PATH`; vazio = só memória), fora do Git.
- Na inicialização o log é reaplicado. Eventos malformados ou transições inconsistentes são ignorados e contados.
- Até 2.000 registros em memória; o log completo permanece em disco. Histórico completo, SQLite e métricas: A.7.

## Avaliação dos resultados do M1 (legado)

O repositório Python do M1 continua liquidando WIN/LOSS/DRAW em `tracking` (horizonte de 1 candle).
Esse resultado não substitui o contrato acima e será unificado no A.7.
