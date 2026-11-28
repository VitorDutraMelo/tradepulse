# TradePulse — Relatório de entrega do bloco A.7

**Histórico e avaliação**
Data: 28/11/2026 · Branch: `feat/tradepulse-v2-frontend` · Destinatários: proprietário e engenharia (ChatGPT)

> **implementado** = código existe · **testado** = testes automatizados com dados sintéticos · **validado real** =
> comprovado com a IQ Option PRACTICE · **validado estatisticamente** = desempenho medido em amostra suficiente.
> Nada deste bloco foi validado com dados reais. Implementar métricas **não** é validação estatística.

## 1. Estado inicial

- Clone em nuvem (Linux) de `feat/tradepulse-v2-frontend`; local = remoto = `56b321cc217321c6e75cf9ee8fdf2dc5a17c7835`, árvore limpa.
- Lidos `CLAUDE.md`, `docs/HANDOFF.md` e os relatórios anteriores. A.5/A.6 aceitos provisoriamente; N.17 aprovado.
- Linha de base: Python 344, backend 117, frontend 40 = 501; ruff, typecheck e builds aprovados.
- Ciclo de vida do A.5 em memória + log JSON-lines; contrato `evaluate()` pronto, liquidação desligada.
- Nenhum dado real disponível (sem relatório `validate:live`, sem banco real).

## 2. Arquitetura de persistência

```
LiveAnalysisService ──publica──▶ AnalysisLifecycleRegistry ──▶ SqliteLifecycleStore ──▶ SQLite (WAL)
        ▲                               ▲    (memória: pendentes + recentes)          analyses (imutável)
        │                               │                                             lifecycle_events (acréscimo)
  IQ gateway (candles) ◀── SettlementService (experimental)                           analysis_state (projeção)
                                                                                      evaluations (1 por metodologia)
  HistoryQueries ◀── /api/v1/iq-option/demo/history/* ◀── frontend (Histórico, Desempenho)
```

- **SQLite via `node:sqlite`**, embutido no Node: nenhuma dependência nativa, mesmo comportamento no Windows e no Linux (ADR-0010).
- O registro do ciclo de vida grava primeiro no banco e só depois na memória. A memória é cache; o banco é a fonte de verdade.
- Inicialização: migrações → importação do JSON-lines do A.5 → carga dos pendentes e recentes → liquidação.

**Verificação de compatibilidade:** `node:sqlite` funcionou no Node 22.23 (aqui) com `tsc`, Vitest e o servidor real.
O proprietário usa Node 24.21, onde a API também existe. Não foi executado no Windows: a primeira execução lá é parte da
validação real. Impedimento técnico relevante: **nenhum encontrado**. Aviso esperado: `ExperimentalWarning` no Node 22.

## 3. Decisões técnicas

| # | Decisão | Situação | Justificativa |
|---|---|---|---|
| T1 | `node:sqlite` em vez de `better-sqlite3` | Tomada (ADR-0010) | Sem compilação nativa no Windows |
| T2 | Banco é a fonte de verdade; JSONL do A.5 só importado | Tomada | Duas fontes de verdade gerariam divergência |
| T3 | Imutabilidade por triggers + eventos + projeção na mesma transação | Tomada | Auditoria e proteção mesmo contra escrita manual |
| T4 | Uma avaliação por análise e metodologia (`UNIQUE`) | Tomada | Impede avaliação dupla, inclusive entre processos |
| T5 | Metodologia `exp-close-to-close-1candle@1` | **Provisória** (ADR-0011) | Coerente com ADR-0003; regra definitiva é N.1 |
| T6 | WIN/LOSS → FAVORABLE/UNFAVORABLE | Tomada (incompatível) | Evitar sugerir ganho financeiro; nenhum dado com os nomes antigos |
| T7 | Empate no denominador da taxa | **Provisória** | Mais conservador; documentado |
| T8 | Liquidação ligada por padrão em modo `experimental` | Tomada | Sem ela não há dados para o A.8; `SETTLEMENT_MODE=off` desliga |
| T9 | Erros da fonte mantêm pendente até 24 h | Tomada | Falha de conexão nunca vira resultado |
| T10 | Registros legados do Python não migrados | **Pendente** (A.8) | Outra metodologia; arquivos preservados |
| T11 | Intervalo de Wilson nas métricas | Tomada | Mostra a incerteza de amostras pequenas |

## 4. Esquema de armazenamento

Detalhado em [HISTORY_AND_PERSISTENCE.md](../HISTORY_AND_PERSISTENCE.md). Tabelas: `analyses` (identidade, ativo, timeframe,
estratégia/versão, candle, direção, estado inicial, causa do WAIT, regras que falharam, motivos, indicadores, qualidade dos
indicadores e aquecimento da EMA 200, contexto M15, qualidade dos dados, diagnóstico, horários de coleta/análise/publicação,
entrada, preço teórico, preço observado, expiração, atraso, tolerância, latências, origem dos dados, `PRACTICE`,
experimental, não operacional), `lifecycle_events`, `analysis_state`, `evaluations` (com versão da metodologia e origem),
`settlement_attempts`, `analysis_corrections`, `imports`, `schema_migrations`. Campos indisponíveis ficam `NULL`.
`CHECK` garante `PRACTICE`, `experimental = 1` e `operational = 0`. Índices por par/tempo, estratégia/versão, direção,
causa, estado, avaliação e metodologia.

## 5. Migrações

- Migração 1 (`history_core`), em `migrations.ts`, aplicada em transação e registrada com SHA-256.
- Verificação a cada inicialização: migração alterada ou banco mais novo **impedem o início** (testado).
- **Migração de dados:** importação idempotente do `lifecycle.jsonl` do A.5 (hash do conteúdo, arquivo somente lido, uma
  transação). No servidor real: 1ª inicialização `IMPORTED` (2 análises, 1 evento); reinício `ALREADY_IMPORTED`; hash do
  arquivo igual antes e depois (`reports/assets/a7/startup-import-*.log`).

## 6. Ciclo de avaliação

```
CANDIDATE_PUBLISHED ──expiração──▶ AWAITING_EVALUATION ──liquidação──▶ EVALUATED (THEORETICAL_RESULT | UNAVAILABLE)
CANDIDATE_LATE ──expiração──▶ EXPIRED (nunca avaliado)
WAIT_*, INVALID: nunca avaliados
```

A liquidação espera a expiração + 3 s, pede os candles pelo gateway compartilhado (sem novo login), exige o candle de entrada
fechado na expiração, registra cada tentativa (`SETTLED`, `CANDLE_NOT_AVAILABLE`, `SOURCE_ERROR`, `UNAVAILABLE`), tenta de
novo com intervalos de 5 s a 5 min, marca `UNAVAILABLE` após 10 min de lacuna da fonte, após 24 h de pendência ou para
entradas além de 999 candles, e retoma os pendentes após um reinício.

## 7. Metodologia experimental

[EVALUATION_METHODOLOGY.md](../EVALUATION_METHODOLOGY.md). Versão `exp-close-to-close-1candle@1`: referência = fechamento do
candle de referência; liquidação = fechamento do candle de entrada; CALL favorável se subir, PUT se cair, igual = empate.
Resultados **teóricos**: `countsAsExecutedOperation = false`, `observed.available = false`.

## 8. Métricas implementadas

Por estratégia + versão + metodologia: total de análises, CALL, PUT, WAIT, candidatos no prazo, atrasados, inválidos,
aguardando avaliação, favoráveis, desfavoráveis, empates, indisponíveis, atraso de publicação (média, mediana, p90, p95, p99,
máximo), distribuição das causas de WAIT (categoria e regra) e tamanho da amostra. **Taxa teórica favorável experimental** =
favoráveis / (favoráveis + desfavoráveis + empates) entre candidatos no prazo com resultado, com numerador, denominador,
exclusões e intervalo de Wilson 95%. Denominador zero → `null` ("Indisponível"), nunca 0%. Rótulo
`DESCRIPTIVE_NOT_STATISTICAL_VALIDATION`.

## 9. Endpoints

Base `/api/v1/iq-option/demo/history` (somente GET): `/status`, `/methodology`, `/analyses` (13 filtros + paginação),
`/analyses/:id`, `/analyses/:id/events`, `/evaluations`, `/metrics`, `/wait-causes`, `/export?format=csv|json`.
Contratos em [API_CONTRACTS.md](../API_CONTRACTS.md#histórico-a7). Endpoints anteriores preservados (`/live`, `/lifecycle`).
Mudança incompatível documentada: `outcome` WIN/LOSS → FAVORABLE/UNFAVORABLE.

## 10. Melhorias do frontend

- Navegação **Painel / Histórico / Desempenho** (barra lateral no desktop, abas no celular).
- **Histórico:** filtros (ativo, período, direção, estado, resultado, causa do WAIT, data), paginação, colunas pedidas (data,
  ativo, timeframe, direção, estado, motivo, preço de referência, expiração, resultado teórico, atraso), detalhe com
  indicadores, contexto M15, diagnóstico, horários, avaliação, eventos e tentativas, e exportação CSV/JSON.
- **Desempenho:** um cartão por estratégia e versão, taxa com denominador, intervalo, exclusões, aviso de amostra pequena,
  latência e causas de WAIT. Estados vazios honestos. Nenhum botão de ordem.

## 11. Testes

| Suíte | A.5/A.6 | A.7 |
|---|---|---|
| Python `pytest` | 344 | **344** (sem mudanças) |
| Python `ruff` | 0 erros | **0 erros** |
| Backend `vitest` | 117 | **184** (+67: banco 8, armazenamento 8, liquidação 15, consultas 22, rotas 7, importação 5, ciclo de vida +2) |
| Frontend `vitest` | 40 | **50** (+10: apresentação, tabela, métricas, estados vazios, integração com o histórico) |
| Typecheck/build backend e frontend; typecheck do `validate-live.ts` | aprovados | **aprovados** |
| **Total** | 501 | **578** |

Cobertura de cada item pedido: [TESTING.md](../TESTING.md#cobertura-pedida-para-a7). Seis testes do A.5 foram ajustados
para as mudanças intencionais de contrato (nomes dos resultados; `EVALUATED` exige avaliação).

## 12. Evidências

- Fumaça do servidor real: banco criado e migrado, JSONL importado, reinício idempotente, arquivo original intacto.
- Integração real frontend ↔ backend: publicação → SQLite → API de histórico → cliente do frontend (payload real do motor sobre velas sintéticas).
- Verificação visual (Playwright, 1440/820/390 px, estado vazio e banco sintético): 0 overflow horizontal, 0 erros de
  JavaScript. Imagens em [`assets/a7/`](assets/a7/). As imagens com dados levam a faixa "DADOS SINTÉTICOS" e origem
  `SYNTHETIC_VISUAL_CHECK`; **não são dados da IQ Option**.

## 13. Limitações

1. **Nenhum dado real.** As métricas não têm amostra real; a liquidação nunca rodou contra a IQ Option.
2. `node:sqlite` não foi executado no Windows; é experimental no Node 22 (estável o suficiente nos testes).
3. A metodologia é experimental e de horizonte fixo de 1 candle; não representa nenhuma regra financeira aprovada.
4. Registros legados do Python (WIN/LOSS) não entram nas métricas.
5. Sem rotação do banco; exportação limitada a 50.000 linhas por chamada.
6. A liquidação depende do backend ligado; desligado por mais de 24 h após a expiração, o candidato vira `UNAVAILABLE`.
7. O M1 continua sem verificação de lacunas; o M5 continua limitado a GBPUSD-OTC.

## 14. Bloqueios

- Validação real e estatística dependem da sessão do proprietário e de semanas de coleta.
- N.1 bloqueia qualquer avaliação "definitiva".

## 15. Pendências

N.1, N.8, N.10, N.13; destino dos registros legados do Python; empate no denominador (provisório); procedimento de 60 min
ampliado para o A.7 em [TESTING.md](../TESTING.md).

## 16. Percentual de implementação

Mesmo critério de 22 itens (1 / 0,5 / 0):

| Valor | Itens |
|---|---|
| 1 (16) | Coleta IQ · Estratégias por timeframe · Estratégia M1 · CALL/PUT/WAIT · Explicação · Horários e validade · Indisponibilidade · Sessão IQ · Responsividade · Documentação · Logs e health · Indicadores · M15 · Gráfico · **Histórico** (0,5 → 1) · **Avaliação** (0,5 → 1) |
| 0,5 (5) | Seleção de ativos · M5 · Qualidade dos dados · PWA · **Estatísticas** (0 → 0,5: só descritivas) |
| 0 (1) | Backtesting |

Soma: 16 + 2,5 = **18,5 / 22 ≈ 84%** (A.5/A.6: 77%).

## 17. Percentual de validação real

**≈ 5–10%**, sem mudança.

## 18. Percentual de validação estatística

**0%**, sem mudança. As métricas existem; não há amostra real nem teste estatístico.

## 19. Commits publicados

| Commit | Conteúdo |
|---|---|
| `80f1a5d` | Backend: SQLite, liquidação experimental, métricas, exportação, importação do JSONL |
| `8d61ce9` | Frontend: Histórico, detalhes e Desempenho experimental |
| *(commit de documentação seguinte)* | Documentação, ADR-0010/0011, evidências, este relatório |

O hash final publicado é confirmado na mensagem de entrega.

## 20. Próximo bloco recomendado

1. **Revisão da engenharia** deste relatório.
2. **Validação real consolidada A.1–A.7 (60 min)** e, em seguida, **coleta contínua em PRACTICE** para formar amostra.
3. **A.8 — Backtesting e validação estatística** sobre a exportação do A.7: separação cronológica (treino/validação),
   amostra mínima definida antes de olhar os dados, comparação com referências ingênuas, testes de hipótese e correção para
   múltiplas comparações; decisão sobre os registros legados do Python.
