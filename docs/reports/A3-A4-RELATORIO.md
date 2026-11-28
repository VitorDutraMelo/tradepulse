# TradePulse — Relatório de entrega dos blocos A.3 + A.4

**Integridade matemática do M5 e contexto M15**
Data: 28/11/2026 · Branch: `feat/tradepulse-v2-frontend` · Destinatários: proprietário e engenharia (ChatGPT)

> Legenda usada em todo o relatório: **implementado** = código existe · **testado** = testes automatizados com
> dados simulados ou sintéticos · **validado real** = comprovado com a IQ Option PRACTICE · **validado
> estatisticamente** = desempenho medido em amostra suficiente. Nada aqui foi validado com dados reais.

---

## 1. Estado inicial encontrado

- Repositório clonado do GitHub em um ambiente de nuvem (Linux). A máquina Windows do proprietário **não estava conectada** a esta sessão.
- Branch `feat/tradepulse-v2-frontend`, árvore limpa, sem alterações locais.
- Commit local = commit remoto = `9c0107c` (o checkpoint informado). Nenhum commit posterior no remoto.
- Documentação existente: todos os documentos listados no pedido existem (`README.md`, `CHANGELOG.md`,
  `docs/PROJECT_STATUS.md`, `ARCHITECTURE.md`, `ROADMAP.md`, `TRADING_STRATEGIES.md`, `DATA_INTEGRITY.md`,
  `SIGNAL_LIFECYCLE.md`, `API_CONTRACTS.md`, `TESTING.md`, `SECURITY.md`, `docs/adr/` com 6 ADRs e
  `docs/reports/A1-A2-RELATORIO.md`). Nenhum ausente.
- Linha de base reproduzida aqui antes de qualquer mudança: Python **247/247**, ruff **0 erros**, backend **70 aprovados + 1 pulado** (71), typecheck e build do backend e do frontend aprovados.

## 2. Commit inicial

`9c0107c` — "docs: permanent project documentation and A.1/A.2 completion report".

## 3. Evidências recuperadas da validação real

**Nenhuma.**

- `backend/data/validation/` não existe no repositório: por decisão de A.1 (ADR-0006), os dados de execução ficam fora do Git.
- Se o proprietário executou o `validate:live`, os relatórios estão apenas no Windows, em `C:\Users\vitor\OneDrive\Documents\GitHub\tradepulse\backend\data\validation\`, e não chegaram a este ambiente.
- **O que falta:** os arquivos `live-validation-*.md` e `.json` e `backend/data/runtime/publications.jsonl`. Eles podem ser colocados no chat (não contêm credenciais; conferir antes) ou o comando pode ser executado de novo depois deste bloco, que agora também mede as causas de WAIT classificadas.
- Consequência: a homologação real de A.1/A.2 **continua pendente**. Nenhuma falha crítica de infraestrutura foi revelada, porque nenhum dado real foi examinado. Por isso este bloco não pôde priorizar correções de A.1/A.2, e seguiu para A.3/A.4 como autorizado.

## 4. Problemas identificados

| # | Problema | Tipo | Evidência |
|---|---|---|---|
| P1 | **EMA 200 com aquecimento insuficiente** (M5 e M15): com 260 velas a semente SMA ainda pesa 54,9% do valor final | Erro de precisão **comprovado** | Forma fechada `(1 − 2/201)^60`; simulação abaixo |
| P2 | **Look-ahead possível no M15:** o M15 era classificado pelo relógio da leitura, não pelo fechamento da vela M5. Uma leitura após a fronteira M15 seguinte podia usar uma vela que não existia quando a vela M5 fechou | Erro de alinhamento **comprovado** (por construção; teste reproduz) | `test_m15_candles_closed_after_the_m5_reference_are_discarded` |
| P3 | Contiguidade exigida em **todas** as 260 velas lidas, não nas 250 da regra | Artefato de implementação | Leitura do código |
| P4 | NEUTRAL do M15 por falta de dados contado como `M15_CONTEXT_NOT_ALIGNED` (parecia filtro de tendência) | Erro de diagnóstico | Leitura do código |
| P5 | Indicadores duplicados no M5 e MACD sem teste numérico | Dívida técnica | `TRADING_STRATEGIES.md` (A.2) |
| P6 | Causas de WAIT sem classificação estruturada | Falta de diagnóstico | Somente textos em `reasons` |

**Simulação de P1** (2.000 passeios aleatórios **sintéticos**, escala de volatilidade semelhante ao GBPUSD M5; erro em relação à EMA 200 convergida, em unidades de ATR 14):

| Velas usadas | Peso da semente | Erro mediano | Erro p95 | Lado close × EMA invertido | Filtro 0,20 ATR alterado |
|---|---|---|---|---|---|
| 250 | 60,7% | 0,507 ATR | 1,538 ATR | 4,3% | 4,2% |
| **260 (antes)** | **54,9%** | **0,471 ATR** | **1,385 ATR** | **3,8%** | **3,9%** |
| 400 | 13,5% | 0,113 ATR | 0,329 ATR | 0,7% | 1,9% |
| 661 | 1,0% | 0,009 ATR | 0,025 ATR | 0,1% | 0,1% |
| **999 (agora)** | **0,034%** | **0,000 ATR** | **0,001 ATR** | **0,0%** | **0,0%** |

O erro da EMA antiga era maior que o próprio limite de distância da regra (0,20 ATR). A simulação mostra uma propriedade matemática do cálculo e **não** diz nada sobre o desempenho da estratégia.

## 5. Correções implementadas

1. **Aquecimento da EMA 200 (P1, ADR-0007):** M5 e M15 leem **999** velas (máximo do cache). Mínimo de 250 velas contíguas **preservado**. A convergência é informada (`indicatorQuality.ema200SeedWeight`, `ema200Convergence`) e **não** virou filtro.
2. **Janela contígua (P3):** os indicadores usam só a janela contígua mais recente. Nenhum cálculo atravessa lacunas e nada é preenchido. Uma lacuna dentro das 250 velas mais recentes continua bloqueando (`DATA_INSUFFICIENT`).
3. **Alinhamento M5 ↔ M15 (P2, ADR-0008):** o M15 recebe o fechamento da vela M5 de referência, descarta velas M15 fechadas depois dele (`alignment.discardedCandlesClosedAfterReference`) e calcula o fechamento esperado a partir desse instante.
4. **Causa do NEUTRAL (P4):** `neutralCause` no M15 e nova `actionability` `M15_CONTEXT_DATA_INSUFFICIENT`.
5. **Classificação de WAIT (P6):** `waitCategory` (`DATA`, `TEMPORAL`, `STRATEGY_FILTER`, `DELIBERATE_BLOCK`), `failedConditions` (ids estáveis de cada regra) e `actionBlock`.
6. **Indicadores comuns (P5):** novo `app/indicators/macd.py`; o M5 delega para `ema`, `rsi`, `macd`, `adx` e `atr` comuns. A equivalência com o código anterior foi provada por teste.
7. **Backend:** esquema zod com os campos novos (todos opcionais), diagnóstico de publicação ampliado, `validate:live` com `m5WaitCategories`, `m5FailedConditions` e `m15NeutralCauses`.

**Não alterado** (protegido por testes): limites de RSI (55–68 / 32–45), ADX ≥ 20, distância ≥ 0,20 ATR, regras de MACD, critérios BULLISH/BEARISH do M15, raio dos swings, inclinação de 3 velas, entrada, expiração, ativo (somente GBPUSD-OTC), `decision.action = WAIT` e todos os textos de motivo.

## 6. Validação matemática dos indicadores

Referência independente: **TA-Lib 0.8.3**, sobre uma série sintética de 700 velas versionada em
`quant-engine/tests/indicators/fixtures/talib_reference_synthetic.json`, além de formas fechadas.

| Indicador | Resultado | Conclusão |
|---|---|---|
| EMA 12, 26 e 200 (semente SMA) | Igual ao TA-Lib em **todos** os valores (≤ 1e-12). Rampa: valor exato `x_t − b(N−1)/2` | Correto |
| Inicialização da EMA | SMA dos `N` primeiros valores, igual ao TA-Lib. O problema era só o aquecimento (P1) | Correto; aquecimento corrigido |
| Aquecimento necessário | Peso da semente `(1 − α)^(n−N)`: 661 velas para ≤ 1%, 999 velas → 0,034%. Teste de perturbação confirma | Quantificado |
| RSI 14 (Wilder) | Igual ao TA-Lib em todos os valores (≤ 1e-9); confere com cálculo manual; extremos 0/100 | Correto |
| MACD 12/26/9 | Mesmos índices do TA-Lib. Diferença ~1e-5 no primeiro valor, porque o TA-Lib inicia a EMA rápida mais tarde; cai para < 1e-12 após 200 velas. Rampa: MACD = sinal = 7 × inclinação, histograma 0 | Correto; convenção documentada |
| ATR 14 (Wilder) | Igual ao TA-Lib em todos os valores (≤ 1e-12) | Correto |
| ADX 14 (Wilder) | Converge ao TA-Lib (< 1e-6 nos últimos 100 valores). A diferença inicial é **totalmente explicada** pela semente do TA-Lib (13 valores somados): reimplementando só essa semente, o resultado bate com o TA-Lib com erro de 1e-10 | Correto (Wilder original); convenção documentada |
| Cópias privadas do M5 (antes de A.3) | Iguais aos módulos comuns (≤ 1e-12) em 20 séries aleatórias e nos casos de série curta | Nenhum valor mudou |

**Finalidade de ADX e ATR** (documentada em `TRADING_STRATEGIES.md`, sem alteração): ADX ≥ 20 evita candidatos em mercado lateral; ATR > 0 é proteção numérica; a distância em ATR evita candidatos em cima da EMA 200. Nenhum dos três está no conjunto aprovado. A decisão continua em N.8.

## 7. Causas comprovadas de WAIT

| Causa | Situação | Como aparece agora |
|---|---|---|
| `decision.action` fixo em WAIT | **Comprovada** (por projeto) | `actionBlock`; candidato aprovado → `waitCategory = DELIBERATE_BLOCK` |
| Cerca de 10 condições simultâneas | **Comprovada** (código) | `failedConditions` lista cada regra que falhou |
| EMA 200 imprecisa | **Comprovada e corrigida** | `indicatorQuality` |
| Lacuna em qualquer uma das 260 velas bloqueava | **Comprovada e corrigida** (só as 250 mais recentes importam) | `M5_GAP_IN_REQUIRED_WINDOW`, `dataQuality.gaps` |
| NEUTRAL do M15 por falta de dados contado como "não alinhado" | **Comprovada e corrigida** | `M15_CONTEXT_DATA_INSUFFICIENT`, `neutralCause` |
| M15 exige 250 velas contíguas (~62 h) e isso é a principal causa de WAIT | **Não comprovada.** Sem dados reais, a frequência das lacunas OTC é desconhecida | Medível pelo `validate:live` (`m15NeutralCauses`, `m15GapCount`) |
| Logins repetidos, carência de 90 s | Comprovada e corrigida em A.1/A.2 | — |

Contagens em séries sintéticas existem nos testes apenas para provar que o diagnóstico funciona. Elas **não** são evidência sobre o mercado.

## 8. Resultado da revisão M15

| Item pedido | Resultado |
|---|---|
| Construção do contexto | Revisada; regras preservadas; `conditions` expõe cada condição |
| 250 velas consecutivas | Mantidas como mínimo; agora contadas na janela mais recente de até 999 velas |
| Interrupção de mercado × falha de coleta | Separadas: lacuna **dentro** da série = fonte (`SOURCE_SERIES_GAP`); menos velas que o pedido = profundidade/resposta; vela não atual = coleta. A API não fornece calendário OTC histórico, então **pausa de mercado e lacuna do servidor não podem ser distinguidas**. Limitação declarada |
| EMA 200 no M15 | Mesma correção do M5; `indicatorQuality` próprio |
| Inclinação | Correta. Observação para N.8: `ΔEMA = α(close − EMA)`, logo a inclinação de 3 velas é fortemente correlacionada com `close > EMA 200` |
| Topos e fundos | Correto: swings estritos, raio 2, últimos dois de cada |
| Look-ahead | Ausente: swings exigem 2 velas fechadas à direita; velas M15 posteriores à referência M5 são descartadas; o resultado é idêntico com ou sem velas futuras na resposta |
| Somente velas fechadas | Provedor filtra `fechamento ≤ agora`; o alinhamento acrescenta `fechamento ≤ referência M5` |
| Alinhamento M5 ↔ M15 | Corrigido (P2) |
| Testes de alta, baixa, neutro e dados insuficientes | 21 testes em `test_m15_context_a4.py` |

## 9. Arquivos alterados

**Novos:** `quant-engine/app/indicators/macd.py`, `quant-engine/app/signals/series_window.py`,
`quant-engine/scripts/generate_indicator_reference.py`, `quant-engine/scripts/generate_m5_contract_fixture.py`,
`quant-engine/tests/indicators/test_reference_values.py`, `quant-engine/tests/indicators/fixtures/talib_reference_synthetic.json`,
`quant-engine/tests/cli/test_m5_engine_a3.py`, `quant-engine/tests/cli/test_m15_context_a4.py`,
`quant-engine/tests/cli/pre_a3_m5_reference.py` (cópia congelada para regressão), `quant-engine/tests/signals/test_series_window.py`,
`backend/src/modules/iq-option-demo-analysis/iq-option-demo-m5-signal.schema.test.ts`,
`backend/src/modules/iq-option-demo-analysis/__fixtures__/m5-signal-a3.synthetic.json`,
`docs/adr/0007-ema200-warmup-and-contiguous-window.md`, `docs/adr/0008-m15-alignment-and-wait-taxonomy.md`, este relatório.

**Alterados:** `quant-engine/app/cli/get_iq_option_demo_m5_signal.py`, `get_iq_option_demo_m5_signal_with_m15.py`,
`iq_option_demo_m15_context.py`, `app/indicators/ema.py`, `app/indicators/__init__.py`,
`tests/cli/test_iq_option_demo_m15_context.py` (limite esperado 260 → 999),
`backend/src/modules/iq-option-demo-analysis/iq-option-demo-m5-signal.schema.ts`,
`backend/src/modules/iq-gateway/live-analysis.service.ts`, `backend/scripts/validate-live.ts`,
`README.md`, `CHANGELOG.md`, `docs/PROJECT_STATUS.md`, `ROADMAP.md`, `TRADING_STRATEGIES.md`,
`DATA_INTEGRITY.md`, `API_CONTRACTS.md`, `ARCHITECTURE.md`, `TESTING.md`, `docs/adr/README.md`.

Frontend: nenhum arquivo alterado.

## 10. Decisões técnicas tomadas

| # | Decisão | Justificativa | Reversível |
|---|---|---|---|
| T1 | Ler 999 velas em vez de 260 | Única forma de corrigir P1 sem inventar dados | Sim (`FETCH_LIMIT`) |
| T2 | Convergência informada, não exigida | Exigir 661 velas seria um novo filtro (não autorizado) | Decisão N.8 |
| T3 | Contiguidade só na janela usada | Regra documentada é "250 contíguas"; lacunas antigas não entram no cálculo. **Efeito:** lacunas antigas deixam de bloquear. Isso muda a disponibilidade de dados, não uma regra; precisa de ratificação em N.8 | Sim |
| T4 | Alinhar M15 ao fechamento M5 | Elimina look-ahead; sem alterar critérios | — |
| T5 | Nova `actionability` `M15_CONTEXT_DATA_INSUFFICIENT` | Separa falta de dados de leitura de tendência | Contrato opcional |
| T6 | Manter a convenção Wilder original do ADX (não a do TA-Lib) | É a definição original; a diferença converge e está documentada | — |
| T7 | Adotar a numeração oficial do roadmap | Pedido da engenharia; a divergência está registrada em `ROADMAP.md` | — |

## 11. Testes anteriores e atuais

| Suíte | `9c0107c` | Agora |
|---|---|---|
| Python `pytest` | 247 | **334** (+87) |
| Python `ruff` | 0 erros | **0 erros** |
| Backend `vitest` | 70 + 1 pulado | **75/75** (+4 novos; o teste de integração Node ↔ Python foi executado) |
| Backend typecheck / build | aprovado | **aprovado** |
| `validate-live.ts` typecheck isolado | aprovado | **aprovado** |
| Frontend typecheck / build | aprovado | **aprovado** |
| **Total automatizado** | 318 | **409** |

Ambiente: Linux, Python 3.14.6, Node 22.23. O proprietário usa Windows com Node 24.21 e Python 3.14.8. A suíte ainda não foi executada nesse ambiente.

## 12. Evidências de funcionamento

- Comparação contra TA-Lib e formas fechadas (seção 6). Os fixtures são **sintéticos** e estão rotulados assim.
- Equivalência com `9c0107c`: 5.000 combinações aleatórias de entradas produzem a mesma decisão e os mesmos motivos; 20 séries produzem os mesmos indicadores.
- Payload real do motor Python (sobre velas sintéticas, sem IQ Option) aceito pelo esquema zod do backend; payload antigo também aceito.
- Integração real Node ↔ Python (`gateway-worker.integration.test.ts`) aprovada.
- **Não existe evidência com dados reais.**

## 13. Regressões identificadas e corrigidas

- `test_returns_confirmed_bullish_m15_context` esperava uma leitura de 260 velas. A mudança para 999 é intencional; o teste foi atualizado.
- Nenhuma outra regressão: os 247 testes anteriores passam sem alteração.

## 14. Limitações

1. **Nada foi validado com dados reais**, nem a homologação de A.1/A.2.
2. A latência de ler 999 + 999 velas a cada fechamento M5 não foi medida (antes eram 261 + 261). Risco: aumento da latência de publicação em relação à tolerância provisória de 30 s.
3. Uma janela entre 250 e 660 velas ainda produz uma EMA 200 imprecisa (sinalizada como `WARMING_UP`, não bloqueada).
4. Pausa de mercado e lacuna do servidor não podem ser distinguidas com a API atual.
5. O M1 continua sem verificação de lacunas (fora do escopo; bloco A.9).
6. Os diagnósticos novos ainda não aparecem na interface (bloco A.6).
7. O motor M5 continua somente GBPUSD-OTC e com `decision.action = WAIT` fixo.
8. A simulação de P1 usa séries sintéticas: prova o erro do cálculo, não o comportamento do mercado.

## 15. Decisões pendentes

| # | Decisão | Insumo entregue por A.3/A.4 |
|---|---|---|
| **N.8** | Regras definitivas M5/M15 | (a) exigir ou não EMA convergida (661 velas para ≤ 1%); (b) ratificar a contiguidade só na janela usada (T3); (c) manter ADX/ATR (finalidade documentada); (d) inclinação M15 quase redundante com `close > EMA 200`; (e) frequência real das causas de WAIT, depois do `validate:live` |
| N.1 | Regra definitiva de entrada | Sem mudança; tolerâncias de 10 s / 30 s continuam provisórias |
| N.7 | SQLite | Sem mudança |
| N.10 | Outros ativos no M5 | Sem mudança. A matemática já é independente do ativo; a restrição é só de escopo |
| N.13 | Acesso remoto | Sem mudança |

## 16. Percentual de implementação (metodologia)

Mesmo critério da auditoria A.0: 22 itens, cada um vale 1 (implementado), 0,5 (parcial) ou 0 (ausente).

| Valor | Itens |
|---|---|
| 1 (13) | Coleta IQ · Estratégias por timeframe · Estratégia M1 · CALL/PUT/WAIT · Explicação · Horários e validade · Indisponibilidade · Sessão IQ · Responsividade · Documentação · Logs e health · **Indicadores** (0,5 → 1) · **M15** (0,5 → 1) |
| 0,5 (7) | Gráfico · Seleção de ativos · M5 (ação fixa em WAIT, um ativo, regras não aprovadas) · Histórico · Avaliação · Qualidade dos dados (M1 sem verificação de lacunas) · PWA |
| 0 (2) | Estatísticas · Backtesting |

Soma: 13 × 1 + 7 × 0,5 = **16,5 / 22 ≈ 75%** (A.1/A.2: 15,5 / 22 ≈ 70%; A.0 rev. 1: 11,5 / 22 ≈ 52%).
Subiram apenas Indicadores e M15 (+1,0). O M5 não subiu: a matemática foi corrigida, mas a ação
continua fixa em WAIT e as regras não estão aprovadas.

## 17. Percentual de validação real

**≈ 5–10%**, sem mudança. Nenhuma execução real foi examinada neste bloco.

## 18. Percentual de validação estatística

**0%**, sem mudança.

## 19. Commits publicados

Commits criados sobre `9c0107c` na branch `feat/tradepulse-v2-frontend` (sem force push e sem reescrita de histórico):

| Commit | Conteúdo |
|---|---|
| `0d63246` | MACD comum, peso da semente da EMA e testes contra TA-Lib |
| `edaa264` | Aquecimento da EMA 200, janela contígua, alinhamento M15 e causas de WAIT |
| `f2cfcbe` | Backend: contrato, diagnóstico e resumos do `validate:live` |
| `d91e306` | Documentação, ADR-0007/0008, roadmap e este relatório |
| *(este ajuste)* | Situação da publicação |

**Publicação no GitHub: não concluída.** O `git push` foi recusado com HTTP 403: a conta temporária do
Claude não tem acesso de escrita a `VitorDutraMelo/tradepulse` (o aplicativo Claude do GitHub não está
instalado ou vinculado para esta conta). Os commits foram entregues ao proprietário como *patches*
(`git am`) e como *bundle* do Git, para aplicação local sem perda de histórico.

## 20. Proposta para o próximo bloco

1. **Homologação real (proprietário, 30–60 min):** `npm run validate:live -- --minutes 60 --pairs EURUSD-OTC:1m,GBPUSD-OTC:1m,GBPUSD-OTC:5m`. Enviar o `.md`/`.json` gerado e `publications.jsonl`. Isso fecha A.1/A.2, mede a latência das 999 velas e mostra as causas reais de WAIT (`m5WaitCategories`, `m15NeutralCauses`).
2. **Decisão N.8** pela engenharia, com esses dados e os insumos da seção 15.
3. **A.7 — Histórico e avaliação:** registrar todo WAIT com `waitCategory` e `failedConditions`, versão da estratégia, estados EXPIRED e NOT_EVALUABLE, liquidação autônoma e SQLite (N.7). É a base para o A.8 (backtesting).
4. Em paralelo, pequeno e isolado: verificação de lacunas no M1 (preparação para A.9).
