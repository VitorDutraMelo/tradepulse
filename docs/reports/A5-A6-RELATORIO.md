# TradePulse — Relatório de entrega dos blocos A.5 + A.6

**Ciclo de vida dos sinais e integração completa do frontend**
Data: 28/11/2026 · Branch: `feat/tradepulse-v2-frontend` · Destinatários: proprietário e engenharia (ChatGPT)

> **implementado** = código existe · **testado** = testes automatizados com dados simulados ou sintéticos ·
> **validado real** = comprovado com a IQ Option PRACTICE · **validado estatisticamente** = desempenho medido em
> amostra suficiente. Nada neste bloco foi validado com dados reais.

## 1. Resumo executivo

- **A.5:** cada análise tem agora uma identidade estável (`estratégia@versão:ativo:timeframe:candle`), um estado
  separado da direção, transições validadas, histórico somente de acréscimo e um contrato de avaliação teórica. O
  registro sobrevive ao reinício do backend (log JSON-lines). Atualizar a página ou reiniciar o backend não cria
  outra análise e não reinicia a validade.
- **A.6:** o painel mostra o estado real do backend: fase do agendador, estado do ciclo de vida, explicação da causa
  de cada WAIT com as regras que falharam, bloqueio deliberado do motor M5, contexto M15 com referência temporal,
  indicadores efetivamente usados (ADX/ATR do M5 identificados como filtros adicionais; aquecimento da EMA 200),
  contagens até a expiração e ao próximo fechamento, conexão honesta e aviso offline. O gráfico M5 passou a ser nativo,
  com eixo temporal real e o candle da análise destacado.
- **Testes:** 409 → **501** automatizados (Python 344, backend 117, frontend 40, sendo o frontend novo). Verificação
  visual em 4 tamanhos × 3 cenários, sem overflow horizontal e sem erros de JavaScript.
- **Regras estratégicas:** nenhuma alterada. Tolerâncias de 10 s / 30 s preservadas.
- **Validação real:** continua pendente. Foi preparado um procedimento consolidado de 60 minutos (A.1–A.6).

## 2. Estado inicial

- Clone em nuvem (Linux) de `feat/tradepulse-v2-frontend`; local = remoto = `0bde55a5e2bca7b455e157516b9a539516130149`, sem alterações locais.
- Lidos `CLAUDE.md`, `docs/HANDOFF.md` e os relatórios A1-A2 e A3-A4.
- Linha de base: Python 334, backend 75 (com o teste de integração Python), frontend sem testes; ruff, typecheck e builds aprovados.
- O que já existia de ciclo de vida: estado de exibição recalculado a cada leitura (`NOT_CURRENT`, `WAIT`, `EXPIRED`,
  `LATE_NOT_ACTIONABLE`, `EXPERIMENTAL_CANDIDATE`) e entrada no fechamento do candle (ADR-0003). Ausentes: identidade
  estável, persistência, histórico de estados, validação de transições, distinção de causas de WAIT no M1 e contrato
  de avaliação.
- Nenhum relatório de validação real foi encontrado (os dados de execução ficam fora do Git e só existem no Windows).

## 3. Funcionalidades implementadas

### A.5 — Ciclo de vida
1. `backend/src/modules/iq-gateway/signal-lifecycle.ts`: `AnalysisLifecycleRegistry` com identidade, registro idempotente,
   máquina de estados (`LIFECYCLE_TRANSITIONS`), detecção de publicação inválida, `refresh()` por tempo, `evaluate()`
   teórico, persistência em log de eventos e reaplicação na inicialização (ADR-0009).
2. Integração ao `LiveAnalysisService`: cada publicação é registrada; a validade exibida vem do primeiro registro;
   `cycle.phase` informa o que o agendador está fazendo.
3. Endpoint `GET /api/v1/iq-option/demo/lifecycle`.
4. M1: `waitCategory` e `failedConditions` em todo WAIT (`DATA`, `TEMPORAL`, `STRATEGY_FILTER`), sem mudar decisões.
5. `validate:live`: `analysisId`, estado e fase por publicação, `lifecycleStates`, `duplicateAnalysisIds`, e não para
   quando o backend é reiniciado no meio da medição.

### A.6 — Frontend
1. `frontend/src/presentation.ts`: regras puras de explicação, conexão, contexto M15, indicadores, contagens e sincronização do gráfico.
2. `frontend/src/components/MarketPanel.tsx`: cartão do mercado extraído do `App.tsx`, com o mesmo design.
3. Gráfico: M5 nativo (`/demo/candles?timeframe=5m`, mesmo cache do motor), eixo temporal real, lacunas vazias,
   candle da análise destacado, estado de sincronização, somente candles fechados.
4. Conexão honesta (8 estados) e aviso de navegador offline.
5. Service worker: nunca responde a requisições de API; guarda só o shell e os arquivos com hash.
6. Infraestrutura de testes Vitest (sem dependências além do `vitest`).

## 4. Correções realizadas

| # | Problema | Correção |
|---|---|---|
| C1 | Reanálise do mesmo candle (ex.: depois de reiniciar) gerava novo `publishedAt` e nova validade | Validade e horário vêm do primeiro registro (idempotência) |
| C2 | Ícone de conexão podia ficar verde sem evidência (por exemplo, sessão `CONNECTED` com dados parados) | `connectionStatus` só é saudável com sessão `CONNECTED` e dados atuais |
| C3 | Gráfico M5 agregado de ~100 candles M1, diferente dos candles do motor | M5 nativo do mesmo cache do motor |
| C4 | Gráfico espaçava candles por índice: uma lacuna da fonte sumia visualmente | Eixo temporal real; lacunas aparecem vazias e são contadas |
| C5 | NEUTRAL do M15 por falta de dados aparecia como "Contexto M15: NEUTRAL" | Exibido como "sem conclusão de mercado" |
| C6 | `validate:live` encerrava com erro se o backend ficasse indisponível | Período indisponível registrado como erro; a medição continua |
| C7 | Painel mostrava ADX/ATR do M5 sem indicar que não fazem parte do conjunto aprovado | Identificados como "filtro adicional · pendente de aprovação (N.8)" |
| C8 | Sem distinção visual entre WAIT por dados, tempo, filtros, M15 neutro ou bloqueio deliberado | Explicação tipada com 19 casos e regras que falharam |

## 5. Ciclo de vida final

Definição completa em [SIGNAL_LIFECYCLE.md](../SIGNAL_LIFECYCLE.md). Resumo:

| Nível | Valores |
|---|---|
| Fase do agendador (`cycle.phase`) | `NOT_STARTED`, `AWAITING_CANDLE_CLOSE`, `COLLECTING_AND_ANALYZING`, `AWAITING_SOURCE_DATA`, `SOURCE_DATA_NOT_PUBLISHED`, `CONNECTION_FAILURE`, `ANALYSIS_FAILURE` |
| Estado da análise (`lifecycle.state`) | `WAIT_DATA_INSUFFICIENT`, `WAIT_TEMPORAL`, `WAIT_STRATEGY_FILTER`, `WAIT_UNCLASSIFIED`, `CANDIDATE_PUBLISHED`, `CANDIDATE_LATE`, `AWAITING_EVALUATION`, `EVALUATED`, `EXPIRED`, `INVALID` |
| Direção | `CALL`, `PUT`, `WAIT` (campo separado) |
| Avaliação | `NOT_APPLICABLE`, `PENDING`, `THEORETICAL_RESULT`, `UNAVAILABLE`, `EXCLUDED_LATE`, `EXCLUDED_INVALID` |

Correspondência com os estados pedidos:

| Pedido | Implementação |
|---|---|
| Aguardando fechamento / disponibilidade / coletando / analisando | Fases `AWAITING_CANDLE_CLOSE`, `AWAITING_SOURCE_DATA`, `COLLECTING_AND_ANALYZING` (coleta e análise acontecem na mesma requisição do worker e não podem ser separadas sem inventar horários) |
| WAIT por dados / filtros / tempo | `WAIT_DATA_INSUFFICIENT`, `WAIT_STRATEGY_FILTER`, `WAIT_TEMPORAL` |
| Candidato experimental CALL/PUT, publicado | `direction` + `CANDIDATE_PUBLISHED` |
| Candidato atrasado | `CANDIDATE_LATE` |
| Expirado | `EXPIRED` (atrasados) e status de exibição `EXPIRED` |
| Aguardando avaliação / avaliado | `AWAITING_EVALUATION` / `EVALUATED` |
| Inválido | `INVALID` |
| Falha de conexão | Fase `CONNECTION_FAILURE` |

## 6. Contratos da API

Ver [API_CONTRACTS.md](../API_CONTRACTS.md). Mudanças, todas compatíveis (campos novos ou valores novos):

- `/live`: `cycle.phase`, `publication.analysisId`, `publication.lifecycle`, `signal.status = INVALID`.
- `GET /demo/lifecycle?symbol=&timeframe=&limit=`.
- `/demo/candles`: aceita `timeframe=5m`.
- Payload M1: `waitCategory` e `failedConditions` (opcionais no esquema).

## 7. Melhorias do frontend

Ativo, timeframe, gráfico real, conexão, atualidade, direção, estado do ciclo de vida, fase do agendador,
estratégia e versão, horários (coleta, análise, publicação), latências, validade (atraso, tolerância, janela,
contagem até a expiração), próximo fechamento com contagem, indicadores da estratégia selecionada com notas,
contexto M15 com o horário do último M15 fechado e o fechamento M5 de referência, motivos do motor, histórico
de estados da análise e últimas análises do par. Valores ausentes aparecem como "—" ou "Indisponível".

## 8. Evidências visuais

Playwright (Chromium), 1440 × 900, 1280 × 800, 820 × 1180 e 390 × 844, painel duplo (EURUSD M1 + GBPUSD M5):

| Cenário | Origem dos dados | Resultado |
|---|---|---|
| Backend real sem credenciais | Backend real; worker Python real; sem login | Todos os painéis "Credenciais ausentes"; ícone não saudável |
| Sintético | Respostas interceptadas, com faixa "DADOS SINTÉTICOS" na imagem | M1 "Estratégia não alinhada" (ADX); M5 "Bloqueio deliberado do motor"; M15 de alta; EMA 200 em aquecimento |
| Offline | Navegador posto offline | "Navegador sem internet", nenhuma direção exibida |

Em todos os 12 casos: overflow horizontal 0 px, 0 erros de JavaScript (`assets/a5-a6/visual-check.json`).

- [Desktop, sintético](assets/a5-a6/synthetic-desktop.png)
- [Celular, sintético](assets/a5-a6/synthetic-phone.png)
- [Desktop, backend real sem credenciais](assets/a5-a6/real-no-credentials-desktop.png)
- [Celular, offline](assets/a5-a6/offline-phone.png)

As imagens sintéticas **não** são dados da IQ Option.

## 9. Testes anteriores e atuais

| Suíte | A.3/A.4 (`0bde55a`) | A.5/A.6 |
|---|---|---|
| Python `pytest` | 334 | **344** (+10: diagnóstico WAIT do M1, M5 nativo de candles) |
| Python `ruff` | 0 erros | **0 erros** |
| Backend `vitest` | 75 | **117** (+42: ciclo de vida 31, serviço 7, rota 2, candles 2) |
| Frontend `vitest` | — | **40** (apresentação 25, painel 6, gráfico 3, service worker 2, integração 4) |
| Typecheck/build backend e frontend; typecheck do `validate-live.ts` | aprovados | **aprovados** |
| **Total** | 409 | **501** |

## 10. Resultados dos testes

Todos aprovados. Executados em Linux (Python 3.14.6, Node 22.23); ainda não no Windows do proprietário.
O teste de integração do frontend sobe o Express real do backend com um gateway falso que devolve o payload
**real** do motor Python sobre velas sintéticas, e verifica: contrato, ciclo de vida, uma única análise após
leituras repetidas, nenhuma análise antiga como atual após desconexão e backend inacessível.

## 11. Decisões técnicas

| # | Decisão | Justificativa |
|---|---|---|
| T1 | Registro do ciclo de vida no backend, não no Python | O backend publica e conhece a validade; o motor continua puro |
| T2 | Log JSON-lines em vez de SQLite | SQLite é a decisão N.7 do A.7; o formato de eventos permite migrar sem perda |
| T3 | Primeira publicação vence | Impede reiniciar a validade e re-datar análises |
| T4 | Coleta e análise como uma fase | Acontecem na mesma requisição; separá-las exigiria horários inventados |
| T5 | Liquidação automática não ligada | O contrato existe e é testado; ligar a liquidação é escopo do A.7 e depende de N.1 |
| T6 | Gráfico M5 nativo (N.17) | Única forma de o gráfico mostrar os mesmos candles do motor; usa o mesmo cache. Precisa de ratificação |
| T7 | Vitest sem jsdom; renderização estática | Proporcional: testa regras e marcação sem dependências pesadas |
| T8 | Service worker guarda os arquivos com hash | Permite abrir o shell offline mostrando que não há dados; a API continua fora do cache |

## 12. Limitações

1. Nenhuma validação real: latência, reconexão, reinício e o comportamento das telas com dados reais continuam não comprovados.
2. `AWAITING_EVALUATION` não avança sozinho para `EVALUATED` (A.7).
3. O log de ciclo de vida não tem rotação; a memória guarda até 2.000 registros.
4. O M1 ainda não verifica lacunas entre candles.
5. A seleção de ativos do M5 continua limitada a GBPUSD-OTC (N.10).
6. A explicação do M1 usa as causas novas; registros anteriores a A.5 aparecem como `WAIT_UNCLASSIFIED`.
7. PWA: sem ícones PNG e sem validação de instalação (A.10). O shell offline depende de uma visita online anterior.
8. O backend aceita apenas loopback: sem acesso pelo celular (N.13).
9. A verificação visual não foi feita no Windows nem em dispositivos físicos.

## 13. Bloqueios

- Validação real e estatística: dependem da sessão do proprietário com credenciais PRACTICE.
- Regra financeira de entrada, expiração e classificação (N.1): bloqueia a liquidação definitiva.

## 14. Pendências

N.1, N.7 (A.7), N.8, N.10, N.13, N.17 (ratificar o M5 nativo). Validação real consolidada de 60 minutos
([TESTING.md](../TESTING.md)).

## 15. Percentual de implementação

Mesmo critério de 22 itens (1 / 0,5 / 0):

| Valor | Itens |
|---|---|
| 1 (14) | Coleta IQ · Estratégias por timeframe · Estratégia M1 · CALL/PUT/WAIT · Explicação · Horários e validade · Indisponibilidade · Sessão IQ · Responsividade · Documentação · Logs e health · Indicadores · M15 · **Gráfico** (0,5 → 1) |
| 0,5 (6) | Seleção de ativos · M5 · Histórico · Avaliação · Qualidade dos dados · PWA |
| 0 (2) | Estatísticas · Backtesting |

Soma: 14 + 3 = **17 / 22 ≈ 77%** (A.3/A.4: 75%). Histórico e Avaliação ficam em 0,5 porque a persistência
completa e a liquidação são do A.7, mesmo com os contratos prontos.

## 16. Percentual de validação real

**≈ 5–10%**, sem mudança.

## 17. Percentual de validação estatística

**0%**, sem mudança.

## 18. Commits publicados

| Commit | Conteúdo |
|---|---|
| `f5c3ca3` | Quant engine: causas de WAIT do M1 e candles M5 nativos |
| `542ca48` | Backend: ciclo de vida, identidade, transições, reinício, `/lifecycle` |
| `36b22da` | Frontend: painel fiel, ciclo de vida, explicações, gráfico, service worker e testes |
| *(commits de documentação seguintes)* | `validate:live`, documentação, ADR-0009, este relatório |

O hash final publicado é confirmado na mensagem de entrega.

## 19. Próximo bloco recomendado

1. **Revisão da engenharia** deste relatório.
2. **Validação real consolidada A.1–A.6 (60 min)** pelo proprietário.
3. **A.7 — Histórico e avaliação:** liquidação automática com o candle de entrada (o `evaluate()` já existe),
   SQLite a partir do log de eventos (N.7), unificação do `tracking` do M1, rotação do log, estatísticas com tamanho
   de amostra e intervalo de confiança, e verificação de lacunas no M1.
