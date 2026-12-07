# Testes e validação

> Testes automatizados **não substituem** a validação com a IQ Option real. Os resultados abaixo
> provam a lógica com dados simulados; o comportamento com a fonte real ainda precisa ser
> comprovado pelo procedimento ao final deste documento.

## A.8.1 + A.8.2 (01/12/2026; não publicado)

| Verificação | Revisão do A.7 (`7883859`) | A.8.1 + A.8.2 |
|---|---|---|
| Python `pytest` / `ruff` | 344 / 0 | **378 / 0** (+34: candles, replay, coletor, `end_time` da sessão) |
| Backend `vitest` | 198 | **252** (+54: estatística contra SciPy, contrato de dados, banco separado, motor, integração Node ↔ Python) |
| Backtest + histórico no Node 24.22 | — | **133 aprovados** |
| Frontend `vitest` | 50 | **50** (sem mudanças) |
| Typecheck e build backend e frontend; typecheck dos scripts | passa | passa |
| `npm run backtest:demo` (sintético, sem IQ Option) | — | aprovado (M1 1.500 decisões; M5 1.300 decisões, 17 avaliados) |
| **Total** | 592 | **680** |

Nenhum teste consulta a IQ Option: o coletor usa fontes falsas e o replay usa candles sintéticos.

## Revisão do A.7 (01/12/2026; Node 22.23 e Node 24.22, Python 3.14.6)

| Verificação | A.7 (`4f0e8d7`) | Depois da revisão |
|---|---|---|
| Python `pytest` / `ruff` | 344 / 0 erros | **344 / 0 erros** (sem mudanças) |
| Backend `vitest` | 184 | **198** (concorrência entre processos, isolamento na liquidação, migração 2, atualização de banco v1, aviso de pasta sincronizada) |
| Frontend `vitest` | 50 | **50** |
| Backend e frontend no **Node 24.22** (Linux) | não executado | **198 + 50 aprovados** |
| Typecheck e build backend e frontend | passa | passa |
| **Total** | 578 | **592** |

O Windows não foi testado (ambiente de nuvem Linux); fica para a validação real.

## Resultados do A.7 (28/11/2026, Node 22.23, Python 3.14.6)

| Verificação | A.5/A.6 (`56b321c`) | Depois do A.7 |
|---|---|---|
| Python `pytest` | 344/344 | **344/344** (sem mudanças no Python) |
| Python `ruff check` | 0 erros | **0 erros** |
| Backend `vitest` | 117/117 (19 arquivos) | **184/184 (25 arquivos)** |
| Backend `tsc --noEmit` e `build` | passa | passa |
| `scripts/validate-live.ts` (typecheck isolado) | passa | passa |
| Frontend `vitest` | 40/40 | **50/50 (6 arquivos)** |
| Frontend `tsc --noEmit` e `vite build` | passa | passa |
| Fumaça do servidor real (migração, importação, reinício) | — | aprovado (logs em `reports/assets/a7/`) |
| Verificação visual (Histórico e Desempenho, 3 tamanhos × vazio/sintético) | — | 0 overflow, 0 erros de JavaScript |
| **Total automatizado** | 501 | **578** |
| Validação real IQ Option PRACTICE | não | **não** |

## Cobertura pedida para A.7

| Tema | Testes (backend `src/modules/history/`, salvo indicação) |
|---|---|
| Persistência e reinício | `sqlite-lifecycle-store.test.ts` ("survives a restart…", "reloads every pending candidate…") |
| Migrações | `database.test.ts`: idempotência, checksum alterado, banco mais novo, migração nova |
| Idempotência e duplicações | "is idempotent…", "returns the stored record when the memory copy was evicted", importação repetida |
| Integridade transacional | "rolls back everything when a transaction fails half-way" |
| Concorrência | "does not duplicate when two backends share the file" |
| Histórico imutável | triggers de `analyses`, `lifecycle_events`, `evaluations`; correção preserva o original |
| Avaliações pendentes, expiração | `settlement.service.test.ts`: não liquida antes da expiração e da margem; espera o candle; retoma após reinício |
| Resultados teóricos e empates | FAVORABLE/UNFAVORABLE/DRAW para CALL e PUT |
| Dados ausentes | falha da fonte continua pendente; lacuna → UNAVAILABLE; tempo máximo; histórico além de 999 candles |
| Atrasados, inválidos, WAIT | "never evaluates WAIT, late or invalid analyses"; exclusões nas métricas |
| Avaliação única | "never evaluates the same analysis twice…", "does not settle twice when two passes overlap" |
| Métricas | `history-queries.test.ts`: amostra, denominador, Wilson, latência, causas de WAIT |
| Separação por estratégia e metodologia | "separates strategies and versions and never mixes methodologies" |
| Filtros e paginação | 13 filtros, páginas, limite de 200 |
| Exportação | CSV/JSON com versões de esquema e metodologia; sem credenciais |
| Estados vazios | API vazia; taxa indisponível (não 0%); telas vazias honestas (frontend) |
| Segurança | rotas somente GET, filtros validados (inclusive contra injeção), 503 sem banco, PRACTICE/experimental/não operacional garantidos por CHECK |
| Integração frontend/backend | `frontend/tests/integration/live-backend.test.ts`: publicação real → SQLite → API de histórico → cliente do frontend |
| Migração do JSON-lines | `jsonl-import.test.ts`: importa, arquivo intacto (SHA-256), idempotente, arquivo crescido, sem duplicar o que já foi gravado ao vivo |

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

1. **Terminal 1 — backend.** Credenciais salvas uma vez no Gerenciador de Credenciais do Windows
   (`manage_iq_option_credentials set`, ver README); nada é digitado aqui:

   ```powershell
   cd backend
   npm run dev
   ```

   Na tela **Conexão**: após a primeira análise deve aparecer "Conectado · PRACTICE", origem "Gerenciador de
   Credenciais do Windows", logins 1 · 1 · 0 e a última leitura de candles se atualizando. Teste de reconexão
   controlada: desligar a rede por ~1 min e religar; o estado passa por "Reconectando"/"Tempo esgotado" e volta a
   "Conectado · PRACTICE" sem rajada de logins (contador de logins cresce pouco, respeitando o intervalo).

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
| 45 | Abrir **Histórico**: as análises dos últimos minutos aparecem com estado, motivo e atraso; abrir uma análise e conferir indicadores, contexto M15 e eventos | A.7 |
| 45 | Candidatos CALL/PUT no prazo passam a "Avaliado (teórico)" poucos segundos após a expiração; o detalhe mostra o candle de liquidação | A.7 |
| 50 | Abrir **Desempenho**: amostra, exclusões, latência e causas de WAIT; com menos de 30 avaliados aparece o aviso de amostra muito pequena | A.7 |
| 55 | Exportar **CSV** e **JSON** pelo Histórico | A.7 |
| — | Celular na mesma rede **não é suportado** (backend só em loopback, N.13): não testar | — |

5. **Ao final**, enviar à engenharia (conferir antes que não há credenciais):
   - `backend/data/validation/live-validation-*.md` e `.json`;
   - `backend/data/runtime/publications.jsonl`;
   - os arquivos exportados pelo Histórico (CSV e JSON) — **não** enviar o `.sqlite` inteiro sem necessidade;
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
| Análises no histórico | uma por candle e par acompanhado; nenhuma duplicada após F5 e reinício |
| Liquidação | todo candidato no prazo termina "Avaliado (teórico)" ou "Resultado indisponível" com motivo; nenhum WAIT, atrasado ou inválido avaliado |
| Métricas | taxa exibida só com denominador > 0, sempre com o denominador e as exclusões |

## Operação local e smoke

`scripts/test-all.ps1` (ou `.sh`) roda toda a verificação acima com o cofre de credenciais desligado. Com o backend
iniciado, `scripts/smoke.ps1` (`npm run smoke`) verifica health, connection, strategy-board, diagnostics e as falhas
esperadas; `backend/src/smoke.test.ts` cobre o mesmo sem servidor. Nenhum dos dois acessa a IQ Option. Ver
[LOCAL.md](LOCAL.md).
