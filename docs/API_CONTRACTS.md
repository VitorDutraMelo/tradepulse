# Contratos da API

Base: `http://127.0.0.1:3001` (somente loopback). Somente `GET` é aceito pelo CORS.
Erros seguem `{ "error": { "code": string, "message": string } }`.

## Novos (A.1/A.2)

### `GET /api/v1/iq-option/demo/live?symbol=&timeframe=`

- `symbol`: um dos 8 ativos OTC; `timeframe`: `1m` ou `5m` (M5 apenas `GBPUSD-OTC`).
- A primeira leitura cria a inscrição; o backend passa a analisar cada fechamento de vela desse par.
- A leitura **nunca** espera uma análise e nunca chama a IQ diretamente.

```jsonc
{
  "data": {
    "strategy": { "id": "m1-trend-ema9-21-rsi-adx-atr", "version": "1.1.0", "label": "…",
                  "timeframe": "1m", "experimentalEngine": false,
                  "methodology": "PROVISIONAL_NOT_APPROVED", "operational": false },
    "symbol": "EURUSD-OTC", "timeframe": "1m",
    "observedAt": "…", "expectedLatestCloseTime": "…", "nextCloseTime": "…",
    "dataState": "CURRENT | AWAITING_NEW_CANDLE | STALE | NO_DATA",
    "cycle": { "running": false, "forCandleClose": null, "attempts": 0, "lastAttemptAt": null },
    "lastError": null | { "code": "IQ_OPTION_RECONNECT_BACKOFF", "message": "…", "at": "…", "retryAt": "…" },
    "gateway": { "workerState": "READY", "sessionState": "CONNECTED", "accountMode": "PRACTICE",
                 "lastErrorCode": null, "nextReconnectAt": null },
    "publication": null | {
      "candleId": "EURUSD-OTC:1m:1795694520",
      "candleOpenTime": "…", "candleCloseTime": "…", "publishedAt": "…",
      "timing": { "clock": "LOCAL_UTC_CLOCK", "serverClockOffsetMs": 0,
                  "candleCloseTimeKind": "DERIVED_OPEN_PLUS_INTERVAL", "scheduledFor": "…",
                  "dataRequestedAt": "…", "dataReceivedAt": "…", "dataReceivedAtKind": "OBSERVED_LOCAL_CLOCK",
                  "analysisStartedAt": "…", "analysisCompletedAt": "…", "publishedAt": "…",
                  "collectionLatencyMs": 0, "processingLatencyMs": 0, "gatewayRoundTripMs": 0,
                  "totalLatencyFromCloseMs": 0, "attempts": 1, "cacheHit": false,
                  "iqCandleAvailabilityAt": null, "iqCandleAvailabilityKind": "NOT_AVAILABLE_FROM_IQ_OPTION_API" },
      "signal": { "action": "CALL|PUT|WAIT", "engineAction": "CALL|PUT|WAIT",
                  "status": "WAIT|EXPERIMENTAL_CANDIDATE|LATE_NOT_ACTIONABLE|EXPIRED|NOT_CURRENT",
                  "operational": false, "timeliness": "ON_TIME|LATE",
                  "publicationDelayMs": 0, "toleranceMs": 10000, "toleranceKind": "PROVISIONAL_EXPERIMENTAL",
                  "theoreticalEntryTime": "…", "theoreticalEntryKind": "REFERENCE_CANDLE_CLOSE",
                  "theoreticalExpirationTime": "…", "theoreticalReferencePrice": 1.1,
                  "theoreticalReferencePriceKind": "REFERENCE_CANDLE_CLOSE",
                  "observedQuoteAtPublication": { "price": 1.1, "sourceTimestamp": "…", "sourceTimestampKind": "OBSERVED_SOURCE", "observedAt": "…" },
                  "reasons": ["…"] },
      "analysis": { /* payload original da estratégia (contratos abaixo) */ }
    }
  }
}
```

Códigos HTTP: `400` (parâmetros), `422` (`STRATEGY_NOT_AVAILABLE_FOR_SYMBOL|TIMEFRAME`),
`429` (`LIVE_SUBSCRIPTION_LIMIT`), `503` (gateway parado).

### Acréscimos de A.5 ao `/live`

- `cycle.phase`: fase do agendador (`NOT_STARTED`, `AWAITING_CANDLE_CLOSE`, `COLLECTING_AND_ANALYZING`,
  `AWAITING_SOURCE_DATA`, `SOURCE_DATA_NOT_PUBLISHED`, `CONNECTION_FAILURE`, `ANALYSIS_FAILURE`).
- `publication.analysisId`: identidade estável `estratégia@versão:ATIVO:tf:abertura`.
- `publication.lifecycle`: registro completo do ciclo de vida (estado, direção, `waitCategory`,
  `failedConditions`, `timeline`, `prices`, `timeliness`, `evaluation`, `history`, `current`).
  Definição em [SIGNAL_LIFECYCLE.md](SIGNAL_LIFECYCLE.md).
- `publication.publishedAt` e `signal.publicationDelayMs`/`timeliness` vêm do **primeiro** registro do id.
- `signal.status` ganhou o valor `INVALID`.

### `GET /api/v1/iq-option/demo/lifecycle?symbol=&timeframe=&limit=` (A.5)

- Todos os parâmetros são opcionais; `limit` de 1 a 200 (padrão 20). `400 INVALID_LIFECYCLE_REQUEST` se inválidos.
- `{ data: { records: LifecycleRecord[] } }`, candle mais recente primeiro. Fonte: memória do backend,
  restaurada do log `data/runtime/lifecycle.jsonl` na inicialização.

### `GET /api/v1/iq-option/demo/status`

`{ data: { gateway: {workerState, workerPid, workerStarts, workerCrashes, queue, requests, lastErrorCode, session, nextRestartAt}, clockOffsetMs, publications, subscriptions[] } }`.
`session` contém `state`, `accountMode`, `credentialsConfigured` (booleano), contadores de login e
reconexão e o desvio do relógio. **Nunca contém e-mail, senha, token ou ssid.**

### `GET /api/v1/diagnostics`

Somente leitura, `Cache-Control: no-store`; nunca inicia o worker nem consulta a IQ Option. `data` segue
`tradepulse.diagnostics/1`: `backend`, `pythonEngine`, `connection` (estado, `accountMode`, `credentialSource`,
sem valores), `storage`, `collection` (`NONE|IN_PROGRESS|STOPPED|COMPLETED|ABORTED|UNREADABLE`, só contagens),
`strategy` e `validation.steps[]` (`OK|PENDING|IN_PROGRESS|BLOCKED|UNKNOWN`) com `blockingReason`. Nenhum caminho de
arquivo é incluído. `ordersSupported` é sempre `false`.

### `GET /api/v1/health`

`{ status: "ok", service, iqGateway: { workerState, sessionState } }`. Indica a API viva, não que a IQ está disponível.

## Existentes (agora servidos pelo gateway)

| Endpoint | Mudança |
|---|---|
| `GET /demo/market-analysis` | Mesmo contrato; usa a sessão persistente. `entryTime` = fechamento da vela de referência |
| `GET /demo/candles` | Servido pelo cache de candles. Desde A.6 aceita `timeframe=1m` ou `5m` (M5 nativo, mesmo cache do motor M5) |
| `GET /demo/m5-sync` | Mesmo contrato; usa a sessão persistente |
| `GET /demo/m5-signal` | Contrato original **mais** o campo `live` (dataState, strategy, publication). `state` é recalculado na leitura; aguarda até 20 s pela análise em andamento. Campos opcionais A.3/A.4 abaixo |
| `GET /demo/m5-validations`, `/demo/binary-signals`, `/demo/analyses` | Sem mudança (leitura de arquivos locais) |
| `/api/v1/market-analysis`, `/market-data`, `/iq-option/signals` | Sem mudança (Binance, legado) |
| `/api/v1/iq-option/real/*` | **Removido da API** (módulo isolado, não montado) |

### Campos adicionados ao payload do motor M5 (A.3/A.4)

Todos opcionais no esquema do backend (registros anteriores continuam válidos). Nenhum campo existente mudou de significado.

| Caminho | Conteúdo |
|---|---|
| (M1) `waitCategory`, `failedConditions` | A.5: `DATA`, `TEMPORAL` ou `STRATEGY_FILTER` e a regra que falhou (`null`/`[]` para CALL/PUT); opcionais |
| `decision.actionBlock` | `EXPERIMENTAL_ENGINE_ACTION_FIXED_TO_WAIT` |
| `decision.waitCategory` | `DATA`, `TEMPORAL`, `STRATEGY_FILTER` ou `DELIBERATE_BLOCK` |
| `decision.failedConditions` | Ids das regras que falharam (lista em TRADING_STRATEGIES.md) |
| `decision.actionability` | Novo valor `M15_CONTEXT_DATA_INSUFFICIENT` |
| `indicatorQuality` e `contextM15.indicatorQuality` | `ema200WindowCandles`, `ema200SeedWeight`, `ema200Convergence` (`CONVERGED`/`WARMING_UP`/`UNAVAILABLE`), `ema200ConvergedMaxSeedWeight` |
| `dataQuality` e `contextM15.dataQuality` | `requestedClosedCandles`, `contiguousTrailingCandles`, `analysisWindowCandles`, `gapCount`, `missingCandlesInGaps`, `gaps[]` |
| `contextM15.neutralCause` | `DATA_INSUFFICIENT`, `DATA_NOT_CURRENT`, `CONDITIONS_NOT_MET` ou `null` |
| `contextM15.conditions` | `closeAboveEma200`, `closeBelowEma200`, `ema200Rising`, `ema200Falling`, `higherHighHigherLow`, `lowerHighLowerLow` |
| `contextM15.swings` | Raio, quantidade de topos e fundos confirmados e os dois últimos de cada |
| `contextM15.alignment` | `referenceCloseTime`, `usableUntil`, `discardedCandlesClosedAfterReference` |

`publication.diagnostics` (log `publications.jsonl`) passa a incluir `waitCategory`, `failedConditions`,
`indicatorQuality` e, no M15, `neutralCause`, `conditions`, `alignment` e `indicatorQuality`.

## Histórico (A.7)

Base `/api/v1/iq-option/demo/history`. Somente `GET`. `503 HISTORY_UNAVAILABLE` se `HISTORY_DB_PATH` estiver vazio;
`400 INVALID_HISTORY_REQUEST` para filtros inválidos; `404 ANALYSIS_NOT_FOUND`.

**Filtros comuns** (todos opcionais): `symbol`, `timeframe` (`1m`/`5m`), `strategyId`, `strategyVersion`,
`from` e `to` (ISO, sobre o fechamento do candle de referência; `from` inclusivo, `to` exclusivo), `direction`,
`state`, `result` (`FAVORABLE`, `UNFAVORABLE`, `DRAW`, `UNAVAILABLE`, `THEORETICAL_RESULT`, `PENDING`,
`EXCLUDED_LATE`, `EXCLUDED_INVALID`, `NOT_APPLICABLE`), `waitCategory`, `failedCondition`, `dataSource`,
`methodologyVersion` (padrão: metodologia atual). Paginação: `page` (≥ 1), `pageSize` (1–200, padrão 50).

| Endpoint | Resposta |
|---|---|
| `GET /status` | `{ schemaVersion, methodology, settlement: { mode, methodologyVersion, pending, label } }` |
| `GET /methodology` | Definição da metodologia experimental atual |
| `GET /analyses` | `{ items: HistoryItem[], page, pageSize, total, totalPages }`, candle mais recente primeiro |
| `GET /analyses/:id` | Análise completa: indicadores, qualidade, contexto M15, diagnóstico, horários, preços, latências, origem, avaliação, eventos, avaliações, tentativas de liquidação, correções |
| `GET /analyses/:id/events` | `{ events: [{ seq, from_state, to_state, at, reason, recorded_at }] }` |
| `GET /evaluations` | Avaliações paginadas (com ativo, estratégia e direção) |
| `GET /metrics` | `{ kind: "DESCRIPTIVE_NOT_STATISTICAL_VALIDATION", methodology, groups[] }`, um grupo por estratégia + versão: `sample`, `results`, `experimentalFavorableRate { value \| null, numerator, denominator, wilson95, definition, excluded, note }`, `latency`, `waitCauses` |
| `GET /wait-causes` | `{ totalWait, byCategory, byFailedCondition }` |
| `GET /export?format=csv\|json` | Download (`Content-Disposition: attachment`); cabeçalhos `X-TradePulse-Schema-Version`, `X-TradePulse-Export-Version`, `X-TradePulse-Methodology`. JSON: `{ meta, rows }`; CSV: uma linha por análise, com as colunas de versão. Até 50.000 linhas |

`HistoryItem`: `analysisId`, `strategyId`, `strategyVersion`, `symbol`, `timeframe`, `candleId`, horários do candle,
`publishedAt`, `direction`, `state`, `waitCategory`, `failedConditions`, `reason`, preços teórico e observado,
entrada e expiração teóricas, `publicationDelayMs`, `toleranceMs`, `timeliness`, latências, `ema200Convergence`,
`dataSource`, `evaluationStatus`, `theoreticalOutcome`, `methodologyVersion`, `settlementPrice`, `settlementCandleId`,
`evaluatedAt`, `includedInExperimentalStatistics`, `experimental: true`, `operational: false`.

### Mudanças incompatíveis do A.7

- `lifecycle.evaluation.theoretical.outcome`: `WIN`/`LOSS`/`DRAW` → `FAVORABLE`/`UNFAVORABLE`/`DRAW`. Nenhum resultado havia sido produzido com os nomes antigos (a liquidação só foi ligada no A.7).
- `lifecycle.evaluation` ganhou `methodologyVersion`, `dataSource` e `theoretical.settlementCandleCloseTime`.

## Protocolo do worker (interno)

JSON por linha em stdin/stdout de `python -m app.gateway.worker`. Comandos permitidos:
`status`, `candles`, `analyze_m1`, `analyze_m5`, `m5_sync`, `shutdown`. Qualquer outro comando é rejeitado com
`INVALID_GATEWAY_REQUEST`. Códigos de erro: `IQ_OPTION_CREDENTIALS_MISSING`, `IQ_OPTION_AUTH_FAILED`,
`IQ_OPTION_PRACTICE_NOT_CONFIRMED`, `IQ_OPTION_RECONNECT_BACKOFF` (com `retryAt`), `IQ_OPTION_UNAVAILABLE`,
`IQ_OPTION_TIMEOUT`, `IQ_OPTION_CONNECT_HUNG`, `IQ_OPTION_DATA_NOT_FOUND`, `GATEWAY_INTERNAL_ERROR`. No
backend: `GATEWAY_QUEUE_FULL`, `GATEWAY_REQUEST_CANCELLED`, `GATEWAY_RESTART_BACKOFF`, `GATEWAY_WORKER_EXITED`, `GATEWAY_STOPPED`.
