# CLAUDE.md — instruções permanentes para o Claude neste repositório

Leia antes de qualquer alteração. Contexto completo de continuidade em [docs/HANDOFF.md](docs/HANDOFF.md).

## Papéis

- **Proprietário:** decisões finais e validação prática (executa `validate:live` com a IQ Option PRACTICE).
- **ChatGPT (engenharia):** arquitetura, planejamento, revisão técnica, definição dos blocos.
- **Claude:** implementação, correção de bugs, testes, documentação e publicação no GitHub.

## Regras inegociáveis

- Somente PRACTICE/DEMO. Nunca executar ordens, nunca operar dinheiro real.
- Nunca inventar candles, preços, resultados ou porcentagens de confiança; nunca apresentar dados simulados ou sintéticos como reais.
- Nunca apresentar sinal atrasado como publicado antes; nunca manipular resultados; nunca garantir lucro.
- WAIT quando as condições não forem satisfeitas.
- Diferenciar sempre: implementado · testado · validado real · validado estatisticamente.
- Credenciais só no Gerenciador de Credenciais do Windows (`python -m app.cli.manage_iq_option_credentials set`) ou em variáveis de ambiente do terminal do backend. Nunca pedir senha no chat, nunca versionar credenciais, nunca expô-las em logs, API ou frontend.
- `change_balance("PRACTICE")` é permitido apenas com o valor fixo, para selecionar e confirmar PRACTICE. Login recusado e PRACTICE não confirmado param a sessão (sem nova tentativa automática).

## Git

- Branch de desenvolvimento: `feat/tradepulse-v2-frontend`. Commits e push autorizados nela.
- Proibido: force push, reescrita de histórico, merge com `main`, deploy público (sem autorização específica).
- Antes de mudar arquivos: conferir branch, commit local × remoto e alterações locais. Não sobrescrever trabalho local.
- Dados de execução (`backend/data/`, `quant-engine/data/**/*.json*`) ficam fora do Git (ADR-0006).

## Limites de alteração de estratégia

Sem aprovação da engenharia, **não alterar**: limites de RSI, regras de entrada e expiração, critérios
direcionais, filtros estratégicos (inclusive ADX/ATR do M5), ativos autorizados, regras de avaliação
financeira. Corrigir erros comprovados de cálculo e implementação é permitido. Decisões bloqueantes
são documentadas e o trabalho continua nas outras partes.

## Arquitetura (não substituir sem necessidade comprovada)

- `frontend/` React + TypeScript + Vite (PWA).
- `backend/` Node + TypeScript + Express, somente loopback; agenda análises no fechamento das velas e gerencia o worker Python.
- `quant-engine/` Python 3.14: indicadores, estratégias, gateway IQ Option persistente (JSON Lines).

## Verificação obrigatória antes de cada commit

```bash
cd quant-engine && python -m pytest -q && python -m ruff check .
```
```bash
cd backend && npm test && npm run typecheck && npm run build
```
```bash
cd frontend && npm test && npm run typecheck && npm run build
```

O teste de integração do backend só roda se existir `quant-engine/.venv` (pode ser um link para o
venv; não versionar). O teste de integração do frontend (`frontend/tests/integration/`) importa o
código do `backend/` e só roda com `backend/node_modules` instalado.

## Invariantes do ciclo de vida (A.5) — não quebrar

- Identidade `estratégia@versão:ATIVO:tf:abertura`; registro idempotente; a primeira publicação vence.
- `publishedAt`, atraso e validade nunca são recalculados por leituras, F5 ou reinício.
- Transições só pelas declaradas em `LIFECYCLE_TRANSITIONS`; histórico somente de acréscimo.
- Direção (CALL/PUT/WAIT) separada do estado; candidatos são sempre experimentais e `operational: false`.
- Atrasados e inválidos nunca entram em estatística; `countsAsExecutedOperation` é sempre `false`.

## Histórico e avaliação (A.7) — invariantes

- SQLite (`node:sqlite`) é a fonte de verdade: `backend/data/history/tradepulse.sqlite`, fora do Git. Nunca versionar `*.sqlite*`.
- Nunca editar uma migração publicada em `backend/src/modules/history/migrations.ts`: criar a próxima versão (o checksum é verificado).
- `analyses`, `lifecycle_events`, `evaluations` e `analysis_corrections` são imutáveis (triggers). Correção = nova linha com justificativa.
- Toda avaliação tem `methodology_version`; nunca misturar metodologias, estratégias ou versões em uma métrica.
- WAIT, atrasados, inválidos, indisponíveis e pendentes nunca entram na taxa; amostra vazia = indisponível, nunca 0%.
- Resultados são teóricos: nunca chamá-los de operações, ganhos ou lucro. Métricas descritivas não são validação estatística.
- Não apagar os arquivos JSON/JSONL legados; a importação só lê.
- Não guardar o banco em pasta sincronizada (OneDrive etc.): usar `HISTORY_DB_PATH` local. O backend avisa na inicialização.
- Esquema atual: migração 2 (`audit_integrity`). Testes não devem fixar o número da versão; usar `MIGRATIONS.length`.

## Backtest (A.8) — invariantes

- `backtest.sqlite` é separado do histórico ao vivo; nunca compartilhar tabelas, dados ou conclusões.
- Proveniência `REAL`/`SYNTHETIC`/`TEST` obrigatória e imutável; conclusões estatísticas só para `REAL`.
- O replay chama as funções de produção do M1/M5/M15; nunca reimplementar uma estratégia no backtest.
- Payout é cenário teórico; a regra de empate não está confirmada; `profitabilityClaim.allowed` é sempre `false`.
- A.8.3 bloqueado: não rodar o coletor real nem backtest real sem autorização expressa do proprietário.

## Frontend (A.6) — regras

- Toda decisão de exibição fica em `frontend/src/presentation.ts` (funções puras com testes).
- Conexão "saudável" só com sessão `CONNECTED` e dados atuais; offline nunca mostra direção.
- NEUTRAL do M15 por falta de dados nunca é apresentado como conclusão de mercado.
- Valor ausente aparece como "—"; nunca usar valores fictícios na interface. Fixtures só em testes, rotuladas como sintéticas.
- Preservar o design escuro existente (`style.css`); não reconstruir a interface.
- Telas Histórico e Desempenho (A.7): sem botões de ordem; estados vazios honestos; taxa sempre com denominador.

## Entrega de cada bloco

Implementação, testes e regressão, evidências, documentação atualizada (`docs/`, `CHANGELOG.md`,
`docs/PROJECT_STATUS.md`), limitações, critérios de aceitação e relatório em `docs/reports/`.
Não iniciar um bloco novo sem a revisão da engenharia.
