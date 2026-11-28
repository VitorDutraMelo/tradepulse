# Estratégias

> Nenhuma estratégia abaixo tem validação estatística. CALL e PUT são **cenários técnicos**, não
> recomendações, probabilidades ou promessas de resultado.

## Separação por timeframe

O backend tem um registro de estratégias (`backend/src/modules/iq-gateway/strategies.ts`):

| Id | Versão | Timeframe | Ativos | Comando do worker |
|---|---|---|---|---|
| `m1-trend-ema9-21-rsi-adx-atr` | 1.1.0 | 1m | 8 OTC | `analyze_m1` |
| `m5-ema200-rsi14-macd-m15` | 0.1.0-experimental | 5m | GBPUSD-OTC | `analyze_m5` |

O painel M5 usa **somente** o motor M5. A estratégia M1 não é mais apresentada como "M5". O endpoint
legado `/demo/market-analysis?timeframe=5m` ainda aplica a estratégia M1 em 5m e existe apenas por
compatibilidade.

## M1 — `IqOptionTrendStrategy` (regras preservadas)

| Regra | Valor |
|---|---|
| Velas mínimas | 29 fechadas (o gateway lê 120) |
| Atualidade | idade da última vela ≤ 1 timeframe (**alterado em A.2**; antes 120 s fixos) |
| Separação das EMAs | `|EMA9 − EMA21| / ATR14 ≥ 0,15`, senão WAIT |
| Força | `ADX14 ≥ 20`, senão WAIT |
| CALL | `EMA9 > EMA21` e `52 ≤ RSI14 ≤ 68` |
| PUT | `EMA9 ≤ EMA21` e `32 ≤ RSI14 ≤ 48` |
| Entrada / expiração | fechamento da vela de referência / +1 vela (**alterado em A.2**, ver SIGNAL_LIFECYCLE.md) |

Versão 1.0.0 → 1.1.0: muda só a parte temporal (entrada e atualidade). Os indicadores, os limiares e
a lógica de decisão são idênticos; o teste `test_m1_decision_rules_are_unchanged` protege esses valores.

## M5 — motor experimental (regras preservadas; matemática revisada em A.3)

Arquivo: `quant-engine/app/cli/get_iq_option_demo_m5_signal.py`.

| Componente | Regra |
|---|---|
| Dados | Lê 999 velas M5 fechadas (A.3; antes 260). Exige **250 velas contíguas** mais recentes e estado `UPDATED` |
| Janela | Indicadores calculados só na janela contígua mais recente; nunca atravessam uma lacuna (ADR-0007) |
| ATR 14 | > 0; distância `|close − EMA200| / ATR14 ≥ 0,20` |
| ADX 14 | ≥ 20 |
| CALL | close > EMA 200; 55 ≤ RSI ≤ 68; MACD > sinal; histograma > 0 e subindo |
| PUT | close < EMA 200; 32 ≤ RSI ≤ 45; MACD < sinal; histograma < 0 e caindo |
| Saída | `decision.action = "WAIT"` sempre (`actionBlock`); candidato em `candidateAction` |

Limites, regras e textos dos motivos são **idênticos** aos de `9c0107c`
(`test_candidate_rules_are_unchanged_on_random_inputs`, 5.000 combinações).

### Finalidade de ADX e ATR (documentação, sem alteração)

ADX e ATR **não fazem parte** do conjunto aprovado (EMA 200, RSI 14, MACD + M15). Foram mantidos porque
as diretrizes proíbem remover filtros sem aprovação (decisão N.8). Finalidade técnica de cada um no código atual:

| Filtro | O que mede | Papel na regra | Observação para N.8 |
|---|---|---|---|
| `ADX 14 ≥ 20` | Força da tendência, sem direção (Wilder) | Evita candidatos em mercado lateral, onde cruzamentos de MACD e a posição em relação à EMA 200 mudam com frequência | O limite 20 é convencional (Wilder sugeria 20–25); sem calibração estatística |
| `ATR 14 > 0` | Volatilidade média (Wilder) | Proteção numérica: divisor da distância | Necessário enquanto a distância em ATR existir |
| `|close − EMA200| / ATR14 ≥ 0,20` | Distância do preço à EMA 200 em unidades de volatilidade | Evita candidatos "em cima" da média, onde o lado da EMA 200 é instável | Com a EMA de 260 velas, o erro da própria EMA (≈ 0,47 ATR) era maior que este limite; corrigido em A.3 |

Na amostra sintética de testes (passeios aleatórios, **não** dados de mercado), o ADX foi o filtro que
mais falhou. Isso não é evidência sobre o mercado real; serve só para mostrar que o diagnóstico conta as causas.

## M15 — contexto (regras preservadas; revisado em A.4)

Arquivo: `quant-engine/app/cli/iq_option_demo_m15_context.py`.

- **BULLISH:** close > EMA 200 (M15), EMA 200 maior que 3 velas antes, e estrutura "topos e fundos ascendentes" (swings estritos com raio 2).
- **BEARISH:** o simétrico.
- **NEUTRAL:** qualquer outro caso. Desde A.4 o motivo é informado em `neutralCause`:
  `DATA_INSUFFICIENT` (menos de 250 velas contíguas ou EMA indisponível), `DATA_NOT_CURRENT` ou `CONDITIONS_NOT_MET`.
- Lê 999 velas M15 e usa a janela contígua mais recente (mínimo 250).
- **Alinhamento (A.4):** só usa velas M15 que já tinham fechado no fechamento da vela M5 de referência (ADR-0008).
- **Sem look-ahead:** um swing só é confirmado com 2 velas fechadas depois dele; as 2 velas mais recentes nunca são swing.
- CALL exige BULLISH; PUT exige BEARISH; caso contrário o candidato vira WAIT.

Observação matemática para N.8 (não aplicada): `EMA_t − EMA_{t−1} = α (close_t − EMA_{t−1})`. Logo
"EMA 200 subindo em 3 velas" equivale a "os 3 últimos fechamentos ficaram, em média ponderada, acima da
EMA anterior". A condição de inclinação é fortemente correlacionada com `close > EMA 200` e acrescenta
pouca informação independente. A estrutura de swings usa somente os dois últimos topos e fundos confirmados.

## Causas de WAIT (A.3)

Cada decisão M5 informa `waitCategory` e `failedConditions` (ADR-0008):

| Categoria | Situações | Ids em `failedConditions` |
|---|---|---|
| `DATA` | Histórico curto, lacuna nas 250 velas, indicadores indisponíveis, M15 sem dados suficientes | `M5_HISTORY_TOO_SHORT`, `M5_GAP_IN_REQUIRED_WINDOW`, `M5_INDICATORS_UNAVAILABLE`, `M15_DATA_INSUFFICIENT` |
| `TEMPORAL` | M5 ou M15 não atualizados | `M5_STATE_STALE`, `M5_STATE_AWAITING_CONFIRMATION`, `M15_STATE_…` |
| `STRATEGY_FILTER` | Uma ou mais regras falharam | `ADX_BELOW_MINIMUM`, `EMA200_DISTANCE_BELOW_MINIMUM`, `RSI_OUTSIDE_CALL_RANGE`, `RSI_OUTSIDE_PUT_RANGE`, `MACD_NOT_ABOVE_SIGNAL`, `MACD_NOT_BELOW_SIGNAL`, `MACD_HISTOGRAM_NOT_POSITIVE/NEGATIVE`, `MACD_HISTOGRAM_NOT_RISING/FALLING`, `CLOSE_EQUALS_EMA200`, `ATR_NOT_POSITIVE`, `M15_TREND_NOT_BULLISH/BEARISH` |
| `DELIBERATE_BLOCK` | Candidato aprovado em todas as regras, mas o motor experimental nunca publica ação | lista vazia; `actionBlock = EXPERIMENTAL_ENGINE_ACTION_FIXED_TO_WAIT` |

Situação das hipóteses de A.2:

| # | Causa | Situação após A.3/A.4 |
|---|---|---|
| 1 | `decision.action` fixo em WAIT | **Comprovada** (por projeto). Agora explícita em `actionBlock` e `DELIBERATE_BLOCK` |
| 2 | ~10 condições simultâneas | **Comprovada** pela leitura do código; agora cada falha é contada |
| 3 | M15 exige 250 velas contíguas; uma lacuna bloqueia | **Parcialmente resolvida:** só lacunas nas 250 velas mais recentes bloqueiam, e passam a aparecer como `DATA`, não como "não alinhado". A frequência real continua **sem comprovação** (sem dados reais) |
| 4 | M5 exige 250 velas contíguas | Igual ao item 3 |
| 5 | Logins repetidos e carência de 90 s | Comprovada e corrigida em A.1/A.2 |
| 6 | EMA 200 com aquecimento curto | **Comprovada e corrigida** em A.3 (ADR-0007) |

## Indicadores (validação numérica A.3)

Todos os indicadores do M5 usam os módulos comuns de `app/indicators/` (as cópias privadas foram
substituídas e o resultado é idêntico ao de `9c0107c`, com diferença ≤ 1e-12).

| Indicador | Módulo | Referência independente | Resultado |
|---|---|---|---|
| EMA (semente SMA), inclusive 12, 26 e 200 | `ema.py` | TA-Lib 0.8.3 e forma fechada da rampa | Igual em todos os valores (≤ 1e-12) |
| RSI 14 de Wilder | `rsi.py` | TA-Lib e cálculo manual | Igual em todos os valores (≤ 1e-9) |
| MACD 12/26/9 | `macd.py` (novo) | TA-Lib e forma fechada (rampa: MACD = 7 × inclinação) | Converge: diferença ~1e-5 no primeiro valor (semente da EMA rápida diferente), < 1e-12 após 200 velas |
| ATR 14 de Wilder | `atr.py` | TA-Lib | Igual em todos os valores (≤ 1e-12) |
| ADX 14 de Wilder | `adx.py` | TA-Lib | Converge: TA-Lib soma 13 valores na semente, TradePulse soma 14 (Wilder original); < 1e-6 nos últimos 100 valores |
| Peso da semente da EMA | `ema_seed_weight` | Forma fechada `(1 − α)^(n − N)` e teste de perturbação | Igual |

O fixture de referência (`tests/indicators/fixtures/talib_reference_synthetic.json`) é um passeio
aleatório **sintético**, gerado por `quant-engine/scripts/generate_indicator_reference.py`.
