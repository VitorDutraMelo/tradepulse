# Registro de decisões arquiteturais (ADR)

| ADR | Título | Estado |
|---|---|---|
| [0001](0001-persistent-iq-gateway-worker.md) | Sessão IQ persistente em um worker Python JSON-lines | Aceita (A.1) |
| [0002](0002-candle-close-scheduling.md) | Agendamento por fechamento de vela, sem atraso fixo | Aceita (A.2) |
| [0003](0003-provisional-entry-and-tolerance.md) | Entrada no fechamento da vela de referência e tolerância de publicação | **Provisória** (A.2) |
| [0004](0004-loopback-only-and-real-account-isolation.md) | Backend apenas em loopback e isolamento da conta REAL | Aceita (A.1) |
| [0005](0005-candle-keyed-cache-and-read-time-freshness.md) | Cache por vela e atualidade calculada na leitura | Aceita (A.2) |
| [0006](0006-runtime-data-out-of-git.md) | Dados de execução fora do Git; persistência JSON mantida | Aceita (A.1); SQLite adotado no A.7 (ADR-0010) |
| [0007](0007-ema200-warmup-and-contiguous-window.md) | Aquecimento da EMA 200 (999 velas) e janela contígua de análise | Aceita (A.3); mínimo definitivo em N.8 |
| [0008](0008-m15-alignment-and-wait-taxonomy.md) | Alinhamento M5 ↔ M15 e classificação das causas de WAIT | Aceita (A.3/A.4) |
| [0009](0009-signal-lifecycle-registry.md) | Registro do ciclo de vida das análises | Aceita (A.5); persistência substituída por SQLite no A.7 |
| [0010](0010-sqlite-history-node-sqlite.md) | Histórico em SQLite com `node:sqlite` | Aceita (A.7); resolve N.7 |
| [0011](0011-experimental-evaluation-and-settlement.md) | Avaliação teórica experimental e liquidação automática | Aceita como experimental (A.7); N.1 pendente |
| [0012](0012-backtest-architecture-and-separation.md) | Arquitetura do backtest e separação dos dados | Aceita (A.8.1/A.8.2); A.8.3 bloqueado |
