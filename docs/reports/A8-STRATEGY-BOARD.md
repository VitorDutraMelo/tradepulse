# Relatório — Strategy Board e robustez (A.8)

_07/12/2026._

| Item | Estado |
|---|---|
| Walk-forward, sensibilidade, bootstrap em blocos, estado da estratégia | Implementado e testado (dados sintéticos/de teste rotulados) |
| Strategy Board (rota + tela) | Implementado, testado e verificado visualmente |
| Limites do M5 injetáveis só para sensibilidade | Implementado; valores, textos e decisões ao vivo inalterados (testes de equivalência e paridade Python × TypeScript) |
| Conexão real, PRACTICE, candles reais, coleta e backtest real | **Não executados** — nenhuma pasta do computador do proprietário disponível por Remote Control; o ambiente em nuvem não alcança `iqoption.com` |

Estado real da estratégia `m5-ema200-rsi14-macd-m15@0.1.0-experimental`: **BLOQUEADA** (nenhum backtest com candles reais).

![Strategy Board sem dados reais](assets/a8/strategy-board-sem-dados-reais.png)

Para executar no Windows: plano `--mode plan-m5` e `npm run backtest:real-m5` ([BACKTEST.md](../BACKTEST.md)); o resultado
aparece automaticamente na tela **Estratégia** com `BACKTEST_DB_PATH` fora do OneDrive.
