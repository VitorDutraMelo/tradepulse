# Testes e validação

> Testes automatizados **não substituem** a validação com a IQ Option real. Os resultados abaixo
> provam a lógica com dados simulados; o comportamento com a fonte real ainda precisa ser
> comprovado pelo procedimento ao final deste documento.

## Resultados atuais (28/11/2026, blocos A.5 + A.6; Node 22.23, Python 3.14.6)

| Verificação | A.3/A.4 (`0bde55a`) | Depois de A.5/A.6 |
|---|---|---|
| Python `pytest` | 334/334 | **344/344** |
| Python `ruff check` | 0 erros | **0 erros** |
| Backend `vitest` | 75/75 (17 arquivos) | **117/117 (19 arquivos)** |
| Backend `tsc --noEmit` e `build` | passa | passa |
| `scripts/validate-live.ts` (typecheck isolado) | passa | passa |
| Frontend `vitest` | não existia | **40/40 (5 arquivos)** |
| Frontend `tsc --noEmit` e `vite build` | passa | passa |
| Verificação visual (Playwright, 4 tamanhos × 3 cenários) | — | 0 overflow horizontal, 0 erros de JavaScript |
| **Total automatizado** | 409 | **501** |
| Validação real IQ Option PRACTICE | não | **não** |

## Cobertura pedida para A.5/A.6

| Tema | Testes |
|---|---|
| Identidade única e idempotência | `signal-lifecycle.test.ts` ("analysis identity"), `keeps one stable analysis id…`, integração frontend ("lists the same analysis once…") |
| Transições válidas e inválidas | matriz completa `only allows the declared forward transitions`, terminais |
| Expiração | `moves an on-time candidate to AWAITING_EVALUATION at expiration`, `expires a late candidate…` |
| Candidatos atrasados | `marks a candidate published after the tolerance…`, `classifies M5 WAIT causes and keeps late M5 candidates out…` |
| Sem alteração retroativa e histórico preservado | `keeps the history append-only and rejects back-dated transitions`, `never dates a refresh transition before…` |
| Reinício do backend | `restores records and transitions…`, `does not re-date an analysis after a backend restart`, eventos malformados |
| Desconexão e dados atrasados | `reports the scheduler phase honestly`, `AWAITING_SOURCE_DATA…`, integração ("never shows the old analysis as current after a disconnection") |
| Dados insuficientes e diagnósticos WAIT | `test_m1_wait_diagnostics.py`, `records an M1 data WAIT…`, `presentation.test.ts` (todas as explicações) |
| Avaliação experimental | WIN/LOSS/DRAW teórico, indisponível, candle errado, antes da expiração |
| Integração frontend/backend | `frontend/tests/integration/live-backend.test.ts` (Express real + payload real do motor sobre velas sintéticas) |
| Offline e PWA | `connectionStatus` offline, painel offline sem ação, `tests/sw.test.ts` (API nunca respondida pelo service worker) |
| Gráfico | eixo temporal real com lacunas vazias, somente candles fechados, duplicados rejeitados, M5 nativo |
| Regressão M1 | `test_m1_decision_rules_are_unchanged` + todos os testes anteriores do M1 |
| Regressão M5/M15 | todos os testes de A.3/A.4 continuam passando sem alteração |

O teste de integração do frontend importa o código do `backend/` e é pulado se `backend/node_modules` não existir.

## Resultados de A.3/A.4 (28/11/2026)

| Verificação | A.1/A.2 (`9c0107c`) | Depois de A.3/A.4 |
|---|---|---|
| Python `pytest` | 247/247 | 334/334 |
| Backend `vitest` | 70 + 1 pulado | 75/75 |

## Cobertura pedida para A.3/A.4

| Tema | Testes |
|---|---|
| EMA, RSI, MACD, ATR e ADX contra TA-Lib | `tests/indicators/test_reference_values.py` (fixture sintético versionado + comparação ao vivo se o TA-Lib estiver instalado) |
| Formas fechadas | rampa (EMA exata; MACD = 7 × inclinação), série constante, RSI 0/100/≈50, peso da semente |
| Convenção do ADX do TA-Lib | `test_adx_difference_is_fully_explained_by_the_talib_seed` |
| Regras do M5 inalteradas | `test_candidate_rules_are_unchanged_on_random_inputs` (5.000 combinações contra a cópia congelada de `9c0107c`), `test_indicator_wrappers_reproduce_the_pre_a3_private_copies` |
| Causas de WAIT | `test_failed_condition_ids` (16 casos), WAIT de dados, temporal, filtro e bloqueio deliberado |
| Aquecimento e janela | `test_requests_999_candles_for_ema_convergence`, `test_indicators_never_cross_an_old_gap`, `test_a_gap_inside_the_required_window_is_a_data_wait` |
| Lacunas | `tests/signals/test_series_window.py` |
| M15: alta, baixa, neutro, dados insuficientes | `tests/cli/test_m15_context_a4.py` |
| Look-ahead e alinhamento | `test_swings_are_never_confirmed_in_the_last_radius_candles`, `test_m15_candles_closed_after_the_m5_reference_are_discarded`, `test_context_is_identical_with_or_without_future_candles` |
| Contrato do backend | `iq-option-demo-m5-signal.schema.test.ts` (payload real do motor sobre velas sintéticas, payload antigo, novo `actionability`, diagnóstico) |

Os fixtures são **sintéticos** e identificados como tal; são regenerados por
`quant-engine/scripts/generate_indicator_reference.py` (requer `numpy` e `ta-lib`) e
`quant-engine/scripts/generate_m5_contract_fixture.py`.

## Resultados de A.1/A.2 (26/11/2026)

| Verificação | Antes de A.1/A.2 (9144f59) | Depois |
|---|---|---|
| Python `pytest` | 208/208 | 247/247 |
| Python `ruff check` | 7 erros | 0 erros |
| Backend `vitest` | 51/51 (14 arquivos) | 71/71 (16 arquivos) |

Removidos: 8 testes dos dois caches eliminados (TTL de 55 s e carência de 90 s), substituídos pelos
testes do cache por vela e do serviço de publicação.

## Cobertura pedida para A.1/A.2

| Tema | Testes |
|---|---|
| Reutilização de sessão | `test_reuses_one_login_for_many_candle_requests`, `reuses one worker process` |
| Reconexão | `test_reconnects_after_the_websocket_drops`, backoff progressivo e limite |
| Concorrência | `never sends two requests to the session at the same time`, deduplicação por chave |
| Timeout | `times out, replaces a stuck worker and restarts with backoff`, `test_candle_timeout_drops_the_session…` |
| Cancelamento | `drops a cancelled request before it reaches IQ Option` |
| Limite de fila | `rejects requests beyond the queue limit` |
| Fechamento M1/M5/M15 | `test_candle_close_identification_per_timeframe`, `test_open_candle_is_never_returned_as_closed` |
| Mudança de vela | `test_a_new_candle_boundary_forces_a_new_request`, `publishes the analysis of the just-closed candle…` |
| Dados atrasados | `retries in a controlled way until the source publishes…`, `gives up on a candle at the next boundary` |
| Cache desatualizado | `test_old_series_is_reported_as_awaiting_never_as_current`, `never presents the previous candle as current…` |
| Análises duplicadas | `does not analyse the same candle twice…`, deduplicação dos repositórios |
| Validade temporal | `marks a candidate published after the tolerance as late…`, expiração, entrada M1/M5 |
| Falhas da fonte | credenciais ausentes, autenticação, PRACTICE não confirmado, indisponibilidade com `retryAt` |
| Preservação do M1 | `test_m1_decision_rules_are_unchanged` + testes antigos da estratégia |
| Motor M5/M15 preservado | testes existentes do M5/M15 + `test_m5_engine_with_m15_uses_one_login…` |
| Proteção contra operações reais | transporte sem métodos de ordem, comandos rejeitados, rotas REAL 404, PRACTICE obrigatório |
| Sem atraso fixo de 90 s | `test_watch_never_waits_a_fixed_ninety_seconds`, coletor dispara na fronteira |
| Integração real Node ↔ Python | `gateway-worker.integration.test.ts` (processo Python real, sem login) |

## Como executar

```powershell
cd quant-engine; .\.venv\Scripts\python.exe -m pytest; .\.venv\Scripts\python.exe -m ruff check .
cd ..\backend;  npm test; npm run typecheck; npm run build
cd ..\frontend; npm test; npm run typecheck; npm run build
```

## Validação real consolidada A.1–A.6 (60 minutos, proprietário, Windows)

Pré-requisito: conta IQ Option com saldo PRACTICE. O TradePulse **não executa ordens**. Credenciais
apenas na sessão do terminal do backend; **nunca** no chat, no Git ou em capturas de tela.

### Preparação (5 min)

```powershell
git pull
cd backend;  npm ci; cd ..
cd frontend; npm ci; cd ..
cd quant-engine; .\.venv\Scripts\python.exe -m pip install -e ".[dev]"; cd ..
```

Conferir que `quant-engine` passa nos testes (`pytest`) antes da sessão real.

### Execução

1. **Terminal 1 — backend** (credenciais só aqui):

   ```powershell
   cd backend
   $env:IQ_OPTION_DEMO_EMAIL = "seu-email"
   $env:IQ_OPTION_DEMO_PASSWORD = "sua-senha"
   npm run dev
   ```

2. **Terminal 2 — frontend:** `cd frontend; npm run dev` e abrir `http://127.0.0.1:5173`.
   Escolher **2 painéis**: `EURUSD-OTC · M1` e `GBPUSD-OTC · M5 (experimental)`.
3. **Terminal 3 — medição automática (60 min):**

   ```powershell
   cd backend
   npm run validate:live -- --minutes 60 --pairs EURUSD-OTC:1m,GBPUSD-OTC:1m,GBPUSD-OTC:5m
   ```

4. **Durante a sessão, conferir no painel e anotar horário e o que viu:**

| Minuto | Verificação | Bloco |
|---|---|---|
| 0–5 | Ícone de conexão "IQ Option PRACTICE conectada"; Conta PRACTICE | A.1 |
| a cada fechamento | O estado volta a "Atualizado" segundos após :00 (M1) e :00/:05 (M5); a latência total aparece | A.2 |
| a cada fechamento | O candle destacado no gráfico é o candle da análise ("Gráfico e análise no mesmo candle") | A.6 |
| qualquer | Painel M5: EMA 200 "Convergida" ou "Em aquecimento"; contexto M15 com horário de referência | A.3/A.4 |
| qualquer WAIT | A explicação mostra a causa e as regras que falharam | A.3/A.5 |
| qualquer CALL/PUT | Estado "Candidato publicado na tolerância" ou "Candidato atrasado"; contagem até a expiração; após a expiração vira "aguardando avaliação" ou "expirado" | A.5 |
| 20 | Pressionar **F5** duas vezes: o id da análise e o horário de publicação **não mudam** | A.5 |
| 30 | **Reiniciar o backend** (Ctrl+C e `npm run dev` de novo). Depois que voltar: o mesmo candle mantém o mesmo id e o mesmo horário de publicação; nenhum registro duplicado no histórico | A.5 |
| 40 | **Desligar a internet por 2 minutos:** aviso "Navegador sem internet", nenhuma direção exibida, ícone vermelho; ao religar, reconexão com backoff e volta a "Atualizado" | A.1/A.6 |
| 50 | Celular na mesma rede **não é suportado** (backend só em loopback, N.13): não testar | — |

5. **Ao final**, enviar à engenharia (conferir antes que não há credenciais):
   - `backend/data/validation/live-validation-*.md` e `.json`;
   - `backend/data/runtime/publications.jsonl` e `backend/data/runtime/lifecycle.jsonl`;
   - as anotações da tabela acima e capturas de tela do painel (sem dados pessoais).

### O que o relatório automático mede

- Cada publicação: candle, `analysisId`, estado do ciclo de vida, fase do agendador, latência, tentativas, ação e status.
- Mediana, p95 e máximo da latência desde o fechamento; logins antes e depois; reinícios do worker.
- Erros e "candle anterior mostrado como atual".
- Causas do WAIT M5 (`m5WaitCauses`, `m5WaitCategories`, `m5FailedConditions`, `m15NeutralCauses`) e convergência da EMA 200.
- `lifecycleStates` e `duplicateAnalysisIds`.

### Critérios de aceitação propostos

| Critério | Valor |
|---|---|
| Latência fechamento → publicação | mediana ≤ 5 s, p95 ≤ 15 s (M1); p95 ≤ 30 s (M5, leitura de 999 + 999 candles) |
| Logins | 1 por sessão do backend (+1 após o reinício manual) |
| Candle anterior mostrado como atual | 0 |
| `duplicateAnalysisIds` | 0 |
| Toda publicação M5 com `waitCategory` | 100% |
| Após F5 e após reinício | mesmo `analysisId` e mesmo `publishedAt` |
| Offline | nenhuma direção exibida enquanto offline |
| Timeouts sem explicação | 0 |
