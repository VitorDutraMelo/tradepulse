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
- Credenciais só em variáveis de ambiente do terminal do backend. Nunca pedir senha no chat, nunca versionar credenciais.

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
cd frontend && npm run typecheck && npm run build
```

O teste de integração do backend só roda se existir `quant-engine/.venv`.

## Entrega de cada bloco

Implementação, testes e regressão, evidências, documentação atualizada (`docs/`, `CHANGELOG.md`,
`docs/PROJECT_STATUS.md`), limitações, critérios de aceitação e relatório em `docs/reports/`.
Não iniciar um bloco novo sem a revisão da engenharia.
