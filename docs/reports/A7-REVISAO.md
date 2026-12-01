# TradePulse — Revisão de engenharia do A.7 e proposta do A.8

Data: 01/12/2026 · Branch: `feat/tradepulse-v2-frontend` · Base: `4f0e8d73ba8a06eae70e24cd7af2508bf2aefa30`
Estado: **correções feitas localmente e NÃO commitadas** (o proprietário pediu autorização explícita antes de commit/push).

> Escopo pedido: revisar o A.7, corrigir apenas problemas reais, identificar a próxima entrega e, se o A.8 não estiver
> definido de forma suficiente, apresentar proposta antes de qualquer código. A validação real de 60 minutos e a coleta
> contínua foram adiadas pelo proprietário e **não** foram executadas.

## 1. Estado inicial

- Branch `feat/tradepulse-v2-frontend`; local = remoto = `4f0e8d7`; `git status` limpo.
- Lidos: `CLAUDE.md`, `docs/HANDOFF.md`, `docs/PROJECT_STATUS.md`, `docs/TESTING.md`, ADR-0010, ADR-0011,
  `HISTORY_AND_PERSISTENCE.md`, `EVALUATION_METHODOLOGY.md`, `A7-RELATORIO.md`.

## 2. Próxima entrega segundo a documentação

`HANDOFF.md` define: **revisão do A.7** → validação real de 60 min → coleta de amostra real → **A.8**.
A validação e a coleta foram adiadas. O A.8 ("Backtesting e validação estatística") existe no roadmap apenas como uma linha
de intenção. Não há contratos, fonte de dados, protocolo nem critérios de aceite. **Ele não está definido o suficiente para
ser implementado.** Por isso esta entrega se limita à revisão e às correções, mais a proposta técnica da seção 6.

## 3. Diagnóstico da revisão

| Item revisado | Resultado | Evidência |
|---|---|---|
| `node:sqlite` com Node 24 | **OK no Linux**; Windows não testado | Node 24.22.3 oficial: API completa (`DatabaseSync`, `isTransaction`), sem aviso experimental; backend 198/198 e frontend 50/50 no Node 24 |
| Migrações e checksum | **OK**; finais de linha não afetam | O checksum é igual com LF e CRLF (o JavaScript normaliza CRLF em template literals). Migração alterada ou banco mais novo bloqueiam o início (testes existentes) |
| Atualização de esquema com dados | **OK** | Banco v1 com dados → v2 na inicialização, registros preservados (teste e servidor real) |
| Duplicação com dois processos | **Sem duplicação, mas com defeito de continuidade (corrigido)** | Ver P1 |
| Imutabilidade | **Lacunas reais (corrigidas)** | Ver P2 |
| Recuperação de pendentes após reinício | **OK** | Pendentes nunca descartados da memória; recarregados do banco; teste "resumes pending settlements after a backend restart" |
| Separação sintético × real | **Rótulo incorreto nos testes (corrigido)**; o banco real nunca recebe dados de teste | Ver P3. Com `NODE_ENV=test`, `createApp` nunca abre o banco real |
| WAIT, atrasado, inválido e indisponível nunca viram resultado | **OK** | Só `AWAITING_EVALUATION` é liquidado; WAIT/atrasado/inválido nunca chegam lá; falha da fonte fica pendente; ausência vira `UNAVAILABLE`; o banco exige `outcome` só com `THEORETICAL_RESULT` |
| Nenhuma rota cria, envia ou executa ordem | **OK** | Nenhuma rota POST/PUT/PATCH/DELETE montada (o módulo de conta real não está montado); CORS só GET; o worker aceita apenas `status`, `candles`, `analyze_m1`, `analyze_m5`, `m5_sync`, `shutdown` |
| Credenciais em logs e respostas | **OK** | O backend nunca lê as variáveis de login (só repassa o ambiente ao worker); o status expõe só `credentialsConfigured`; mensagens de erro do Python passam por redação; tentativas de liquidação gravam só o código do erro |
| Banco em pasta sincronizada (Windows do proprietário) | **Risco real (mitigado com aviso)** | Ver P4 |

## 4. Problemas encontrados e corrigidos

**P1. Dois processos no mesmo banco: o processo que perdia a disputa ficava travado.**
Reproduzido com dois registros no mesmo arquivo. O banco recusava corretamente a transição duplicada, mas:
(a) `refresh()` lançava erro (`GET /live` responderia 500);
(b) a liquidação abortava a passada inteira no primeiro registro;
(c) a memória ficava para sempre no estado antigo, bloqueando os demais pendentes desse processo.

Correção:
- novo `ConcurrentChangeError`; o registro ressincroniza a memória a partir do banco (mantendo a mesma referência de objeto);
- `refresh()` não falha por isso;
- a liquidação isola erros por análise.

Testes novos: dois processos com uma única avaliação, ressincronização, um registro com erro sem bloquear os outros e transição direta concorrente.

**P2. Imutabilidade prometida e não garantida.**
Na sonda, o banco permitia `UPDATE`/`DELETE` em `settlement_attempts` e `imports`, além de forjar ou apagar o estado em `analysis_state`.
Correção: **migração 2 (`audit_integrity`)**:
- triggers que tornam tentativas e importações somente de acréscimo;
- `analysis_state` só aceita valores que seguem um evento da mesma análise com o mesmo estado, e mais novo que o anterior;
- `analysis_state` não pode ser apagado.

A migração 1 não foi editada. Testes novos cobrem os triggers e a atualização de um banco v1 com dados.

**P3. Dados sintéticos com a origem dos dados reais.**
O auxiliar dos testes do histórico usava `dataSource = "iq_option_demo"`.
Correção: `synthetic:test`, com teste garantindo que um filtro por `iq_option_demo` não encontra linhas sintéticas.

**P4. Banco dentro do OneDrive.**
O clone do proprietário está em `OneDrive\Documents\GitHub\tradepulse`, então o caminho padrão
`backend/data/history/tradepulse.sqlite` também fica no OneDrive. A sincronização pode travar ou corromper os arquivos `-wal`/`-shm` do SQLite.
Correção: aviso `history_db_in_synchronised_folder` na inicialização (OneDrive, Dropbox, Google Drive, iCloud) e documentação.
O caminho padrão **não** foi alterado: é decisão do proprietário.
Recomendação: `HISTORY_DB_PATH=%LOCALAPPDATA%\TradePulse\tradepulse.sqlite`.

**Verificado sem problema (não alterado):**
- checksum × CRLF;
- rotas e ordens;
- credenciais;
- recuperação após reinício;
- integridade das exclusões (WAIT, atrasados, inválidos, indisponíveis).

## 5. Arquivos alterados (não commitados)

| Arquivo | Mudança |
|---|---|
| `backend/src/modules/iq-gateway/signal-lifecycle.ts` | `ConcurrentChangeError`, ressincronização, `refresh()` tolerante |
| `backend/src/modules/history/sqlite-lifecycle-store.ts` | Lança `ConcurrentChangeError` |
| `backend/src/modules/history/settlement.service.ts` | Isolamento de erros por análise |
| `backend/src/modules/history/migrations.ts` | **Migração 2** `audit_integrity` (a migração 1 continua intacta) |
| `backend/src/modules/history/database.ts` | `syncedFolderWarning()` |
| `backend/src/server.ts` | Registra o aviso de pasta sincronizada |
| `backend/src/modules/history/test-helpers.ts` | Origem `synthetic:test` |
| Testes do backend (`database`, `history-queries`, `history.router`, `settlement.service`, `sqlite-lifecycle-store`) | Novos testes; versão do esquema não fixada |
| `frontend/tests/integration/live-backend.test.ts` | Versão do esquema não fixada |
| `CLAUDE.md`, `CHANGELOG.md`, `docs/HANDOFF.md`, `docs/HISTORY_AND_PERSISTENCE.md`, `docs/TESTING.md`, este relatório | Documentação |

Nenhuma mudança em M1, M5, M15, no motor Python, nas rotas existentes ou nas telas.

## 6. Resultado dos testes

| Suíte | `4f0e8d7` | Após a revisão |
|---|---|---|
| Python `pytest` / `ruff` | 344 / 0 | **344 / 0** |
| Backend `vitest` (Node 22.23) | 184 | **198** |
| Backend `vitest` (Node 24.22) | — | **198** |
| Frontend `vitest` (Node 22.23 e 24.22) | 50 | **50** |
| Typecheck e build backend e frontend; typecheck do `validate-live.ts` | aprovados | **aprovados** |
| **Total** | 578 | **592** |

Fumaça no servidor real (Node 22, sem credenciais, liquidação desligada): banco v1 com dados (sintético, origem
`SYNTHETIC_VISUAL_CHECK`) atualizado para v2, 41 registros preservados, aviso de pasta sincronizada emitido.

## 7. Como validar localmente (sem credenciais e sem consultar a IQ Option)

No Windows (PowerShell), na raiz do repositório, **sem** definir `IQ_OPTION_DEMO_EMAIL`/`IQ_OPTION_DEMO_PASSWORD`:

```powershell
cd quant-engine; .\.venv\Scripts\python.exe -m pytest -q; .\.venv\Scripts\python.exe -m ruff check .; cd ..
cd backend; npm ci; npm test; npm run typecheck; npm run build; cd ..
cd frontend; npm ci; npm test; npm run typecheck; npm run build; cd ..
```

Os testes não consultam a IQ Option: usam gateways falsos e o worker Python real sem credenciais, que deve
recusar o login. Isso não é prova de funcionamento real; prova a lógica com dados sintéticos.

## 8. Pendente para a validação real posterior

1. Rodar `node:sqlite` **no Windows com Node 24.21** (nunca executado em Windows).
2. Definir `HISTORY_DB_PATH` fora do OneDrive antes da primeira sessão real.
3. Procedimento de 60 minutos (TESTING.md): latência, logins, liquidação real, Histórico, Desempenho, exportação, F5, reinício e queda de internet.
4. Primeira liquidação contra candles reais da IQ Option PRACTICE.
5. Validação estatística: impossível sem amostra real.

## 9. Proposta técnica do A.8 — Backtesting e validação estatística (para aprovação; nenhum código escrito)

### Objetivo
Medir, com protocolo definido antes de olhar os dados, se as estratégias M1 e M5 têm desempenho teórico distinguível de
referências ingênuas. O A.8 não produz sinais novos nem altera estratégias.

### Componentes propostos
1. **Conjunto de dados de candles** (manifesto JSON + arquivo de candles): ativo, timeframe, período, origem (IQ Option PRACTICE),
   SHA-256, lacunas detectadas. Somente candles fechados reais. Fixtures sintéticas só em testes, com origem `synthetic:*`.
2. **Motor de replay (Python)**: percorre o conjunto candle a candle e chama **o mesmo código** do M1, do M5 e do M15. Usa só os
   candles fechados até cada instante, com o M15 alinhado ao fechamento M5 (mesma regra do A.4). Gera análises no formato do histórico.
3. **Armazenamento separado**: banco próprio de backtest (`backtest.sqlite`) ou origem `backtest:<hash do conjunto>`. Resultados
   de backtest **nunca** entram nas métricas ao vivo.
4. **Avaliação**: a mesma metodologia versionada (`exp-close-to-close-1candle@1`), reaproveitando o código do A.7.
5. **Protocolo estatístico pré-registrado**: separação cronológica (exploração / validação / teste final, sem embaralhar);
   referências ingênuas (sempre CALL, sempre PUT, direção do candle anterior, aleatória com semente fixa); teste binomial
   unilateral contra 50% e contra cada referência; correção de Holm para múltiplas comparações; tamanho mínimo de amostra
   calculado antes. Por exemplo, para detectar 55% contra 50% com α = 0,05 e poder de 80% são necessários cerca de 620
   resultados avaliados por estratégia e versão.
6. **Relatório do backtest** (Markdown/JSON) e leitura no frontend (opcional, somente leitura).

### Contratos envolvidos
Manifesto do conjunto de dados; registro de execução do backtest (versão da estratégia, metodologia, conjunto, parâmetros do
protocolo, semente); formato de exportação do A.7 (reutilizado); nenhuma rota de escrita na API pública.

### Riscos
- **Fonte de dados**: obter histórico exige consultar a IQ Option (até 1000 candles por pedido: cerca de 16 h de M1, 3,5 dias de
  M5 e 10 dias de M15). Isso é coleta, hoje adiada pelo proprietário. Sem dados reais, o A.8 só pode ser construído e testado com
  dados sintéticos e não produz validação.
- **Ativos OTC**: a série OTC é gerada pela corretora; um resultado nela pode não se generalizar.
- **Sobreajuste e espiar os dados**: mitigados pelo protocolo pré-registrado e pelo conjunto de teste final usado uma vez.
- **Look-ahead no replay**: mitigado por reutilizar o código de produção e por testes de invariância a candles futuros.
- **N.1 pendente**: o resultado vale só para a metodologia experimental.

### Critérios de aceite propostos
1. O replay reproduz exatamente as decisões do motor ao vivo para os mesmos candles (teste de equivalência).
2. Adicionar candles futuros ao conjunto não muda nenhuma decisão passada (teste de look-ahead).
3. Backtest e dados ao vivo nunca se misturam (teste de separação).
4. O protocolo (cortes, referências, α, amostra mínima) fica gravado antes da execução, e o relatório o cita.
5. Com amostra abaixo do mínimo, o relatório declara "inconclusivo", nunca um percentual de acerto como conclusão.
6. Testes, typecheck, ruff e builds aprovados; nenhuma alteração em M1, M5 ou M15.

### Decisões necessárias antes de qualquer código
1. **Fonte dos dados históricos**: autorizar uma coleta de candles PRACTICE, sem análise e sem ordens, ou aguardar a coleta ao vivo.
2. Parâmetros do protocolo: α, poder, efeito mínimo de interesse, proporções dos cortes cronológicos.
3. Armazenamento: banco separado (recomendado) ou mesma base com origem distinta.
4. Destino dos registros legados do Python (WIN/LOSS): excluir do A.8 (recomendado) ou importar como conjunto separado.
