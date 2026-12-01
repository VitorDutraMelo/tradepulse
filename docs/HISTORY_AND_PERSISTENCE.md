# Histórico e persistência (A.7)

> O histórico guarda **o que o TradePulse publicou** e **o que aconteceu depois**. Nenhum dado é
> inventado. Os resultados são teóricos e experimentais; nenhuma ordem é executada. Decisão: [ADR-0010](adr/0010-sqlite-history-node-sqlite.md).

## Armazenamento

| Item | Valor |
|---|---|
| Motor | SQLite embutido no Node (`node:sqlite`, `DatabaseSync`). Não exige compilação nativa: funciona igual no Windows e no Linux |
| Requisito | Node ≥ 22.16 (`engines` no `backend/package.json`). Testado com Node 22.23; o proprietário usa Node 24.21 |
| Arquivo | `backend/data/history/tradepulse.sqlite` (`HISTORY_DB_PATH`; vazio desativa o histórico). Fora do Git (`backend/data/`, `*.sqlite*`) |
| Modo | WAL, `foreign_keys = ON`, `busy_timeout = 5000`, `synchronous = NORMAL` |
| Transações | `BEGIN IMMEDIATE` (trava de escrita adquirida no início); qualquer erro faz `ROLLBACK` de tudo |
| Aviso | O Node 22 imprime `ExperimentalWarning: SQLite is an experimental feature`. É esperado e não afeta o funcionamento. O Node 24.22 não imprime o aviso |
| **Pasta sincronizada** | **Não** guardar o banco em OneDrive, Dropbox, Google Drive ou iCloud: o cliente de sincronização pode travar ou enviar pela metade os arquivos `-wal`/`-shm` e corromper o banco. O clone do proprietário está dentro do OneDrive, então o caminho padrão também está. Definir `HISTORY_DB_PATH`, por exemplo `%LOCALAPPDATA%\TradePulse\tradepulse.sqlite`. O backend registra `history_db_in_synchronised_folder` na inicialização quando detecta isso |

## Esquema (migração 1, `history_core`)

| Tabela | Conteúdo | Imutabilidade |
|---|---|---|
| `analyses` | Uma linha por análise publicada: identidade, ativo, timeframe, estratégia/versão, candle, direção, estado inicial, causa do WAIT, regras que falharam, motivos, indicadores, qualidade dos indicadores (aquecimento da EMA 200), contexto M15, qualidade dos dados, diagnóstico, horários (coleta, análise, publicação, entrada, expiração), preços (teórico e observado), atraso, tolerância, pontualidade, latências, tentativas, origem dos dados, `PRACTICE`, `experimental = 1`, `operational = 0`, registro original em JSON | Triggers recusam `UPDATE` e `DELETE` |
| `lifecycle_events` | Trilha de auditoria: cada mudança de estado com `from`, `to`, `at`, motivo e horário de gravação. `UNIQUE (analysis_id, to_state)` | Triggers recusam `UPDATE` e `DELETE` |
| `analysis_state` | Projeção do estado atual (estado, avaliação, `last_event_seq`), gravada na **mesma transação** do evento | Atualizada só com um novo evento |
| `evaluations` | No máximo uma avaliação por análise e metodologia (`UNIQUE (analysis_id, methodology_version)`); resultado teórico ou indisponível | Triggers recusam `UPDATE` e `DELETE` |
| `settlement_attempts` | Cada tentativa de liquidação: `SETTLED`, `CANDLE_NOT_AVAILABLE`, `SOURCE_ERROR`, `UNAVAILABLE` | Somente acréscimo |
| `analysis_corrections` | Correções excepcionais: campo, valor original, valor corrigido e justificativa (mínimo de 10 caracteres). O registro original **não** muda | Triggers recusam `UPDATE` e `DELETE` |
| `imports` | Importações de arquivos legados, identificadas pelo SHA-256 do conteúdo | — |
| `schema_migrations` | Versão, nome, **checksum SHA-256** e data de cada migração | — |

Índices: `(symbol, timeframe, candle_close_time)`, `(strategy_id, strategy_version, candle_close_time)`,
`direction`, `wait_category`, `candle_close_time`, `analysis_state.state`, `analysis_state.evaluation_status`,
`evaluations (methodology_version, status, outcome)`, eventos e tentativas por análise.

## Migração 2 (`audit_integrity`, revisão do A.7)

| Garantia | Trigger |
|---|---|
| `settlement_attempts` somente de acréscimo | recusa `UPDATE` e `DELETE` |
| `imports` somente de acréscimo | recusa `UPDATE` e `DELETE` |
| `analysis_state` só segue o log de eventos | `INSERT`/`UPDATE` exigem um evento da mesma análise com `to_state` igual ao estado; `UPDATE` exige evento mais novo |
| `analysis_state` não pode ser apagado | recusa `DELETE` |

Bancos criados na versão 1 são atualizados automaticamente na inicialização, sem perder dados (testado).

## Migrações

- Definidas em `backend/src/modules/history/migrations.ts`, numeradas e aplicadas em ordem, cada uma em uma transação.
- O checksum é verificado em toda inicialização. Uma migração editada depois de aplicada **impede o backend de iniciar** (`MigrationIntegrityError`). Um banco criado por uma versão mais nova também é recusado.
- Regra: nunca editar uma migração publicada; criar a próxima versão.

## Fluxo de gravação

```
publicação (LiveAnalysisService)
   └─ registry.register()  ──▶ INSERT OR IGNORE analyses + evento inicial + analysis_state   (1 transação)
refresh por tempo / liquidação
   └─ registry.transition() ──▶ verifica o estado atual no banco (otimista)
                                 + INSERT lifecycle_events + UPDATE analysis_state
                                 + INSERT evaluations (se EVALUATED)                         (1 transação)
```

- **Idempotência:** a primeira publicação de um `analysisId` vence. Uma repetição devolve o registro gravado.
- **Concorrência:** dois backends no mesmo arquivo não duplicam a análise (chave primária). Uma transição feita a partir de um estado desatualizado é recusada pelo banco (`ConcurrentChangeError`). O processo que perdeu a disputa **ressincroniza a memória a partir do banco**. A atualização por tempo e a liquidação seguem normalmente; antes da revisão do A.7 esse processo ficava preso no estado antigo.
- **Isolamento na liquidação:** um erro em uma análise não interrompe a passada; as demais continuam e a análise com erro é tentada de novo mais tarde.
- **Banco antes da memória:** se a gravação falha, o estado em memória não é alterado.
- **Reinício:** na inicialização o backend reaplica as migrações, importa o log do A.5 (se houver), carrega os registros pendentes (nunca descartados da memória) e retoma a liquidação.

## Migração do log JSON-lines do A.5

- Origem: `backend/data/runtime/lifecycle.jsonl` (`LIFECYCLE_STORE_PATH`). O arquivo é **somente lido**: nunca é alterado nem apagado.
- Idempotente: o SHA-256 do conteúdo fica em `imports`; o mesmo conteúdo não é importado de novo. Se o arquivo crescer, só o que é novo entra (as restrições do banco recusam duplicatas).
- Uma transação para o arquivo inteiro. Linhas malformadas ou transições inconsistentes são contadas em `skipped`.
- As análises importadas recebem `data_source = 'migrated:lifecycle.jsonl'` e indicadores/contexto `null` (o log do A.5 não os guardava).
- Com o SQLite ativo, o log JSON-lines **deixa de ser escrito**: o banco é a fonte de verdade.
- Os registros legados do Python (`quant-engine/data/iq-option-demo-binary-signals/` e `iq-option-demo-m5-validations/`) **não** foram migrados: usam outra metodologia (WIN/LOSS do repositório Python) e continuam intactos no disco. Decisão pendente para o A.8.

## API

Ver [API_CONTRACTS.md](API_CONTRACTS.md#histórico-a7). Base: `/api/v1/iq-option/demo/history`.

## Exportação

`GET /history/export?format=csv|json` com os mesmos filtros do histórico. Inclui `schemaVersion`,
`exportFormatVersion` e a versão da metodologia (cabeçalhos `X-TradePulse-*` e colunas ou `meta`), até
50.000 linhas (`truncated` indica corte). Não contém credenciais nem dados pessoais. O formato foi pensado
para o A.8 (backtesting): uma linha por análise, com indicadores e contexto M15 em JSON.

## Operação

- Backup: copiar o arquivo `.sqlite` com o backend parado (ou usar `sqlite3 .backup`).
- Para recomeçar do zero, renomear o arquivo com o backend parado. **Não** apagar dados reais sem decisão do proprietário.
