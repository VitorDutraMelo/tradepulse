# Changelog

Formato inspirado em [Keep a Changelog](https://keepachangelog.com/pt-BR/1.1.0/). Datas em UTC.

## [Operação local confiável] — 2026-12-07

### Adicionado
- `GET /api/v1/diagnostics` (`tradepulse.diagnostics/1`, somente leitura, sem caminhos nem credenciais): backend,
  motor Python, sessão PRACTICE e origem da credencial, armazenamento, estado da coleta histórica (lido dos arquivos
  de estado do coletor em `COLLECTION_DIR`), estado da estratégia e checklist do que falta para validar.
- Aba **Diagnóstico** (substitui "Conexão", que continua embutida nela) e avisos de estado também no Strategy Board:
  backend fora do ar, motor Python ausente, sem conexão, sem dados reais, coleta em andamento, backtest inconclusivo,
  estratégia bloqueada, critérios não atendidos, banco em pasta sincronizada.
- Scripts `scripts/start-backend|start-frontend|test-all|smoke` (`.ps1` e `.sh`); bancos em `%LOCALAPPDATA%\TradePulse`.
- Smoke tests: `backend/src/smoke.test.ts` (Vitest) e `npm run smoke` contra o backend em execução.
- [docs/LOCAL.md](docs/LOCAL.md).

## [A.8 — Strategy Board e robustez] — 2026-12-07

### Adicionado
- Walk-forward (5 janelas), sensibilidade dos limites (6 vizinhos, só desenvolvimento), bootstrap em blocos móveis
  (risco e drawdown) e estado da estratégia `VALIDADA/EXPERIMENTAL/INCONCLUSIVA/BLOQUEADA` no resultado do backtest
  (`tradepulse.backtest.result/2`) e no relatório.
- `GET /api/v1/strategy-board` e tela **Estratégia**: regras e versão, período e qualidade dos candles, candidatos,
  avaliados, indisponíveis, excluídos, favoráveis/desfavoráveis/empates, IC 95%, risco, drawdown, walk-forward e
  sensibilidade. Somente backtests REAL da mesma versão.

### Alterado
- M5: limites aprovados em `M5Thresholds`/`PRODUCTION_THRESHOLDS` (mesmos valores e textos; ao vivo inalterado);
  o replay aceita variantes **somente** para a sensibilidade.

### Não executado
- Coleta e backtest reais: nenhuma pasta do computador do proprietário disponível por Remote Control.

## [Conexão persistente + A.8.3 preparado] — 2026-12-01

### Adicionado
- Credenciais no Gerenciador de Credenciais do Windows (`keyring`, fixado em `WinVaultKeyring`; cofres em texto puro
  recusados) e comando `python -m app.cli.manage_iq_option_credentials set|status|delete` (sem eco, sem conexão).
  Ordem: variáveis do terminal → cofre. `IQ_OPTION_CREDENTIAL_STORE=off` desliga (replay e testes sempre desligam).
- `GET /api/v1/iq-option/demo/connection`: diagnóstico somente leitura a partir do estado em cache (sem login).
- Tela **Conexão** no frontend: desconectado, conectando, conectado PRACTICE, reconectando, erro de autenticação,
  limite de requisições, tempo esgotado, credenciais ausentes, PRACTICE não confirmado, limite de reconexões, parado;
  última leitura, origem das credenciais, contadores.
- A.8.3 preparado (não executado): plano `--mode plan-m5` (uma sessão, profundidade primeiro, para no primeiro erro)
  e `npm run backtest:real-m5`.

### Alterado
- Sessão: lock de concorrência; login recusado e PRACTICE não confirmado **param** sem nova tentativa; `RATE_LIMITED`
  com espera mínima de 300 s; limite de 10 falhas seguidas; quedas repetidas entram no backoff; PRACTICE reconfirmado
  a cada 5 min durante a reutilização. Snapshot com `halted`, `haltCode`, `lastSuccessfulRequestAt`,
  `lastPracticeCheckAt`, `credentialSource`.
- Worker Node: o orçamento de reinícios só zera após uma resposta bem-sucedida; para (`HALTED`) após 5 reinícios
  seguidos ou se a sessão parou por segurança.
- Coletor histórico: erros fatais da sessão param na hora (`iq-history-collector@2`).

### Inalterado
- M1, M5, M15, estratégias, painel de análises e histórico.

## [Blocos A.8.1 + A.8.2] — 2026-12-01 — não publicado (aguardando autorização)

### Adicionado
- Backtest (A.8.1): contrato de conjunto de candles com proveniência obrigatória (`REAL`/`SYNTHETIC`/`TEST`) e hash,
  validação idêntica em Python e TypeScript, banco separado `backtest.sqlite` (imutável, recusa o histórico ao vivo),
  replay Python com as funções de produção do M1/M5/M15 sem look-ahead, avaliação com a metodologia do A.7,
  referências ingênuas, partição cronológica, Wilson, binomial exato, duas proporções, Holm, amostra mínima,
  valor esperado teórico com payout como cenário (0.85; 0.80 e 0.90) e empate configurável e não confirmado,
  conclusões bloqueadas para dados não reais, qualidade insuficiente ou amostra pequena.
- Comandos `npm run backtest:demo`, `backtest:import`, `backtest:run`; gerador sintético `python -m app.backtest.synthetic`.
- Coletor histórico (A.8.2) `python -m app.cli.collect_iq_option_history`: leitura paginada para trás, ritmo limitado,
  retomável, medição de profundidade, rejeição de candles inválidos; **bloqueado** sem `--i-authorize-real-iq-option-read`.
- `docs/BACKTEST.md`, ADR-0012.

### Alterado
- `IqSession.fetch_candles` aceita `end_time` opcional (padrão inalterado: agora).
- `BACKTEST_DB_PATH` (padrão `data/backtest/backtest.sqlite`).

### Inalterado
- M1, M5, M15, histórico do A.7, rotas e frontend.

## [Revisão do A.7] — 2026-12-01 — não publicada (aguardando autorização)

### Corrigido
- Dois backends no mesmo banco: o processo que perdia a disputa de uma transição ficava preso no estado antigo; a atualização
  por tempo lançava erro (`GET /live` responderia 500) e a liquidação abortava a passada inteira. Agora ele ressincroniza a
  partir do banco (`ConcurrentChangeError`) e segue normalmente, sem duplicar nada.
- Um erro em uma análise não interrompe mais a passada de liquidação das demais.
- Migração 2 (`audit_integrity`): `settlement_attempts` e `imports` passam a ser somente de acréscimo, e `analysis_state` só pode
  seguir um evento do log (antes era possível forjar ou apagar o estado). A documentação prometia isso, mas não havia garantia no banco.
- Os dados sintéticos dos testes do histórico usavam a origem `iq_option_demo`; agora usam `synthetic:test`.

### Adicionado
- Aviso `history_db_in_synchronised_folder` quando o banco está em OneDrive/Dropbox/Google Drive/iCloud (o clone do proprietário está no OneDrive).

## [Bloco A.7] — 2026-11-28 — branch `feat/tradepulse-v2-frontend`

### Adicionado
- Histórico em SQLite com `node:sqlite` (sem dependência nativa): migrações versionadas com checksum, WAL,
  transações `BEGIN IMMEDIATE`, triggers de imutabilidade, eventos somente de acréscimo, correções justificadas. ADR-0010.
- Importação idempotente do log JSON-lines do A.5 (o arquivo é só lido; SHA-256 registrado).
- Metodologia experimental `exp-close-to-close-1candle@1` e liquidação automática (`SETTLEMENT_MODE=experimental|off`)
  com margem, novas tentativas registradas, tempos limite e `UNAVAILABLE`. ADR-0011.
- API `/api/v1/iq-option/demo/history`: análises (filtros e paginação), detalhe, eventos, avaliações, métricas
  descritivas, causas de WAIT, metodologia, status e exportação CSV/JSON com versões.
- Frontend: navegação Painel/Histórico/Desempenho, histórico com detalhes e exportação, desempenho experimental
  por estratégia e versão com denominador, exclusões, intervalo de Wilson e estados vazios honestos.
- Documentos `HISTORY_AND_PERSISTENCE.md` e `EVALUATION_METHODOLOGY.md`.

### Alterado
- `lifecycle.evaluation.theoretical.outcome`: WIN/LOSS → FAVORABLE/UNFAVORABLE (incompatível; nenhum resultado havia sido produzido).
- `EVALUATED` exige uma avaliação; o candle de liquidação precisa estar fechado na expiração.
- Registros pendentes nunca são descartados da memória.
- O log JSON-lines do A.5 não é mais escrito quando o SQLite está ativo.
- `engines.node >= 22.16` no backend; `.gitignore` ignora `*.sqlite*`.

### Inalterado
- Matemática do M1, filtros do M5, contexto M15, limites de RSI, ativos, tolerâncias provisórias.

## [Blocos A.5 + A.6] — 2026-11-28 — branch `feat/tradepulse-v2-frontend`

### Adicionado
- Backend: `AnalysisLifecycleRegistry` (identidade `estratégia@versão:ativo:tf:candle`, registro idempotente,
  transições declaradas, histórico somente de acréscimo, detecção de publicação inválida, contrato de avaliação
  teórica, log JSON-lines `data/runtime/lifecycle.jsonl` restaurado no início). ADR-0009.
- `/live`: `cycle.phase`, `publication.analysisId`, `publication.lifecycle`, status `INVALID`.
- `GET /api/v1/iq-option/demo/lifecycle`.
- M1: `waitCategory` e `failedConditions` em todo WAIT (regras inalteradas).
- Frontend: componente `MarketPanel`, regras de apresentação (`presentation.ts`), explicação das causas de WAIT,
  contexto M15 com referência temporal, indicadores com aquecimento e filtros adicionais identificados,
  contagens até a expiração e o próximo fechamento, histórico das análises, estado de conexão honesto e aviso offline.
- Frontend: Vitest (40 testes), incluindo integração real com o backend Express.
- Procedimento consolidado de validação real A.1–A.6 (60 min) em `docs/TESTING.md`.

### Alterado
- A validade exibida vem do primeiro registro da análise; atualizar a página ou reiniciar o backend não a reinicia.
- Gráfico M5 nativo (antes agregado de M1, N.17), eixo temporal real com lacunas vazias, candle da análise destacado.
- `/demo/candles` aceita `5m`.
- Service worker: nunca responde a API; armazena só os arquivos estáticos com hash.
- `validate:live`: registra estados do ciclo de vida, ids duplicados e não para se o backend reiniciar.

### Inalterado (comprovado por teste)
- Regras, limites e textos de decisão do M1, do M5 e do M15; tolerâncias provisórias de 10 s e 30 s.

## [Blocos A.3 + A.4] — 2026-11-28 — branch `feat/tradepulse-v2-frontend`

### Adicionado
- `app/indicators/macd.py` (MACD 12/26/9 comum), `ema_seed_weight` e `ema_length_for_seed_weight`.
- `app/signals/series_window.py`: lacunas da série e janela contígua mais recente.
- Payload M5: `indicatorQuality`, `decision.waitCategory`, `decision.failedConditions`, `decision.actionBlock`,
  `dataQuality` ampliado (janela contígua, lacunas).
- Payload M15: `neutralCause`, `conditions`, `swings`, `alignment`, `indicatorQuality`, `dataQuality` ampliado.
- `actionability` `M15_CONTEXT_DATA_INSUFFICIENT`.
- Testes numéricos contra TA-Lib (fixture sintético versionado) e formas fechadas; regressão contra a
  cópia congelada do motor M5 de `9c0107c`; testes M15 de alta, baixa, neutro, dados insuficientes e look-ahead.
- `validate:live` resume `m5WaitCategories`, `m5FailedConditions` e `m15NeutralCauses`.
- ADR-0007 e ADR-0008; relatório `docs/reports/A3-A4-RELATORIO.md`.

### Alterado
- M5 e M15 leem 999 velas (antes 260) e calculam os indicadores só na janela contígua mais recente
  (mínimo de 250 velas preservado). Corrige o aquecimento da EMA 200 (semente 55% → 0,034%).
- O M15 usa somente velas fechadas até o fechamento da vela M5 de referência (corrige look-ahead possível).
- O motor M5 usa os módulos comuns de indicadores no lugar das cópias privadas (valores idênticos).
- Roadmap com a numeração oficial da engenharia (divergência registrada).

### Inalterado (comprovado por teste)
- Limites de RSI, ADX, distância em ATR, regras de MACD, critérios do M15, entrada, expiração, ativos e `decision.action = WAIT`.

## [Blocos A.1 + A.2] — 2026-11-26 — branch `feat/tradepulse-v2-frontend`

### Adicionado
- Worker Python persistente (`app.gateway.worker`) com **uma** sessão IQ Option PRACTICE: PRACTICE verificado
  após o login, reconexão com backoff progressivo, espera de candles com prazo, relógio do servidor IQ,
  logs estruturados com redação de credenciais.
- Cache de candles por vela (ativo/timeframe/última vela fechada), compartilhado por análise, gráfico e liquidação.
- `GatewayWorker` no backend: fila limitada, deduplicação, cancelamento, timeout com reinício do worker.
- `LiveAnalysisService`: análise disparada em cada fechamento de vela, retentativas controladas, uma publicação
  por vela, atualidade e validade calculadas na leitura, log JSON-lines de publicações com diagnóstico de WAIT.
- Endpoints `GET /api/v1/iq-option/demo/live` e `/status`; `/health` informa o estado do gateway.
- Painel: estado da sessão, atualidade, estratégia e versão, selos "experimental" e "não operacional",
  abertura teórica, expiração, preço teórico × observado, atraso × tolerância, latências e tentativas.
- `npm run validate:live`: procedimento de validação real para o proprietário.
- Documentação permanente (`docs/`), ADRs 0001–0006, auditorias A.0 como referência histórica.

### Alterado
- M1: a entrada passa a ser o fechamento da vela de referência (antes: fronteira após o horário da análise).
  A atualidade passa a ser 1 timeframe (antes: 120 s fixos). Regras de decisão inalteradas (versão 1.1.0).
- Painel M5 usa o motor M5 + M15 (experimental, somente GBPUSD-OTC), nunca mais a estratégia M1.
- `/demo/m5-signal` serve a publicação do agendador; o campo `state` é recalculado na leitura.
- Coletor M5: dispara na fronteira e repete até a vela ser publicada.
- Backend aceita apenas `HOST` de loopback; CORS com lista de origens, somente GET.

### Removido
- Carência artificial de 90 s (coletor e cache M5) e o cache M1 de 55 s.
- Rotas `/api/v1/iq-option/real/*` da API (módulo isolado, não montado).
- Do Git (cópias locais preservadas): 155 registros JSON, backups, `tsbuildinfo`, `egg-info`, arquivo vazio
  e teste duplicado.

### Corrigido
- D1 (vela errada no M5), D2 (consulta desalinhada), D3 (limite de 120 s no M5), D4/D5 (logins repetidos e
  concorrentes), D6/R2 (vela anterior apresentada como atual), D7 (horários e latência), D8 (relógio local
  apenas), R1 (atraso de 90 s), R3/R4 (pressão de logins e timeout), 7 erros do ruff.

## [9144f59] — 2026-11-21
- Motor M5, contexto M15, cache M5, histórico de validações (estado auditado em `docs/audits/A0-auditoria-rev1.md`).
