# Roadmap

Cada bloco termina com relatório, aprovação da engenharia e publicação.

## Numeração oficial (engenharia, 28/11/2026)

| Bloco | Objetivo | Estado |
|---|---|---|
| A.0 | Auditoria inicial | **Concluído** (rev. 1 em `docs/audits/`) |
| A.1 | Segurança e conexão persistente | **Implementado e testado**; homologação real pendente |
| A.2 | Sincronização temporal | **Implementado e testado**; homologação real pendente |
| A.3 | Revisão matemática M5 | **Implementado e testado** (indicadores validados contra TA-Lib, aquecimento da EMA 200, causas de WAIT); regras definitivas em N.8 |
| A.4 | Validação do contexto M15 | **Implementado e testado** (alinhamento M5 ↔ M15, janela contígua, causa do NEUTRAL); validação com dados reais pendente |
| A.5 | Ciclo de vida dos sinais | **Aceito provisoriamente**; implementado e testado (identidade, estados, transições, reinício, contrato de avaliação); regra financeira depende de N.1 |
| A.6 | Integração completa do frontend | **Aceito provisoriamente**; implementado e testado (ciclo de vida, explicações, M15, indicadores, gráfico M5 nativo, conexão honesta, offline); estatísticas dependem de A.7/A.8 |
| A.7 | Histórico e avaliação | **Implementado e testado** (SQLite, histórico imutável, liquidação experimental, métricas descritivas, exportação, telas); validação real pendente |
| A.8 | Backtesting e validação estatística | **A.8.1 e A.8.2 implementados e testados com dados sintéticos (não publicados)**; **A.8.3 (coleta e backtest reais) bloqueado** até nova autorização |
| A.9 | Revisão M1 | |
| A.10 | Estabilização geral e PWA | Depende de N.13 para acesso remoto |
| A.11 | Documentação final e lançamento | |

## Divergência registrada com a numeração anterior

A documentação de A.1/A.2 usava outra ordem. Nenhuma funcionalidade foi duplicada; só os rótulos mudam:

| Conteúdo | Numeração anterior | Numeração oficial |
|---|---|---|
| Histórico e avaliação | A.6 | **A.7** |
| Backtesting | A.7 | **A.8** |
| Revisão do M1 | A.8 | **A.9** |
| Frontend completo | A.9 | **A.6** |
| A.0.1 Higiene do repositório | A.0.1 | incluída em A.1 |

Relatórios e ADRs antigos mantêm a numeração da época em que foram escritos.

## Ordem recomendada a partir daqui

1. **Revisão da engenharia** do A.7.
2. **Validação real consolidada A.1–A.7** (60 min, proprietário), procedimento em [TESTING.md](TESTING.md). Ela produz os primeiros dados reais do histórico.
3. **Coleta de amostra real**: deixar o backend rodando em PRACTICE para acumular análises e avaliações. Sem amostra, o A.8 não tem o que medir.
4. **A.8 — Backtesting e validação estatística** (somente após a revisão): separação cronológica, tamanho de amostra mínimo, comparação M1 × M5 × referências ingênuas, testes de hipótese, a partir da exportação do A.7.
5. Decisões N.1 e N.8 com os dados reais; depois A.9 → A.10 → A.11.
