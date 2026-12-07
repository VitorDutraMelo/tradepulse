# Estado do projeto

_Atualizado em 07/12/2026 (operação local confiável)._

Legenda: **Validado** = comprovado com a IQ Option real · **Testado** = testes automatizados ·
**Implementado** = código existe sem teste específico · **Parcial** · **Ausente** · **Bloqueado**.

## Matriz de funcionalidades

| Funcionalidade | Estado | Observação |
|---|---|---|
| Sessão IQ persistente (1 login, PRACTICE verificado, backoff) | **Testado** | Lock, parada em login recusado/PRACTICE não confirmado, rate limit, limite de reconexões (01/12); validação real pendente no Windows |
| Credenciais no Gerenciador de Credenciais do Windows | **Testado** | Cofre falso nos testes; uso real pendente no Windows |
| Diagnóstico da conexão (rota + tela Conexão) | **Testado** | Verificação visual real só no estado "credenciais ausentes" |
| Diagnóstico local (rota + aba Diagnóstico, checklist de validação) | **Testado** | Smoke contra backend real em Linux; scripts `.ps1` não executados no Windows |
| Fila, deduplicação, limite, cancelamento, timeout com reinício | **Testado** | |
| Coleta de velas fechadas com relógio do servidor IQ | **Testado** | |
| Cache de candles por vela | **Testado** | |
| Agendamento por fechamento de vela, sem atraso fixo | **Testado** | |
| Horários observados/derivados e latências | **Testado** | Latência real ainda não medida |
| Atualidade e validade calculadas na leitura | **Testado** | |
| Tolerância provisória M1 10 s / M5 30 s | **Testado** | Metodologia não aprovada |
| Estratégia M1 (EMA 9/21, RSI, ADX, ATR) | **Testado** | Regras preservadas; sem validação estatística |
| Motor M5 (EMA 200, RSI, MACD) | **Parcial** | Experimental; somente GBPUSD-OTC; ação final sempre WAIT (`DELIBERATE_BLOCK`); EMA 200 convergida com 999 velas (A.3); causas de WAIT classificadas; regras sem aprovação (N.8) |
| Contexto M15 | **Testado** | Alinhado ao fechamento M5, janela contígua, `neutralCause` (A.4); metodologia não aprovada; sem dados reais |
| Separação de estratégias por timeframe (registro + painel) | **Testado** | Versão gravada na identidade da análise (A.5) |
| Ciclo de vida dos sinais (identidade, estados, transições, reinício) | **Testado** | A.5; liquidação automática pendente (A.7); regra financeira pendente (N.1) |
| Indicadores EMA (inclusive 200), RSI, MACD, ADX, ATR | **Testado** | Validados contra TA-Lib e formas fechadas (A.3); módulo comum, sem cópias no M5 |
| Histórico persistente (SQLite, imutável, filtros, paginação, detalhes, exportação) | **Testado** | A.7; sem dados reais ainda; registros legados do Python não migrados |
| Avaliação teórica e liquidação automática | **Testado** | A.7: metodologia experimental `exp-close-to-close-1candle@1`; regra definitiva pendente (N.1) |
| Estatísticas de desempenho | **Parcial** | Métricas descritivas por estratégia/versão/metodologia com denominador e Wilson (A.7); inferência e backtesting no A.8 |
| Backtesting | **Parcial** | Replay sem look-ahead, banco separado, protocolo, estatística, walk-forward, sensibilidade e bootstrap em blocos testados com dados sintéticos; coleta e backtest reais não executados |
| Strategy Board (1 estratégia versionada) | **Testado** | Estado atual real: BLOQUEADA (sem backtest com candles reais) |
| Frontend: conexão, atualidade, latência, estratégia, ciclo de vida, explicações, M15 | **Testado** | 40 testes Vitest + verificação visual em 4 tamanhos (A.6); sem dados reais |
| Frontend: gráfico de candles | **Testado** | M1 e M5 nativos, eixo temporal real, candle da análise destacado (A.6) |
| Frontend: histórico e desempenho experimental | **Testado** | A.7: telas Histórico e Desempenho, estados vazios honestos, verificação visual |
| Responsividade | **Testado (visual)** | 1440, 1280, 820 e 390 px sem overflow horizontal (A.6) |
| PWA | **Parcial** | Service worker nunca responde a API (testado); shell offline com aviso; ícones PNG e instalação no A.10 |
| Segurança: loopback, CORS, REAL isolado, redação | **Testado** | Acesso remoto não disponível |
| Documentação permanente | **Implementado** | Este conjunto de documentos |
| Validação real com IQ Option PRACTICE | **Bloqueado** | Nenhum relatório `validate:live` disponível no repositório; requer o procedimento em TESTING.md |

## Percentuais (critério da auditoria A.0: 22 itens, 1 / 0,5 / 0)

| Medida | A.0 rev. 1 | A.1/A.2 | A.3/A.4 | A.5/A.6 | Agora (A.7) |
|---|---|---|---|---|---|
| Implementação | 11,5 / 22 ≈ 52% | 15,5 ≈ 70% | 16,5 ≈ 75% | 17,0 ≈ 77% | **18,5 / 22 ≈ 84%** |
| Validação funcional real | ≈ 5–10% | ≈ 5–10% | ≈ 5–10% | ≈ 5–10% | **≈ 5–10%** |
| Validação estatística | 0% | 0% | 0% | 0% | **0%** |

Itens que mudaram no A.7: Histórico (0,5 → 1), Avaliação (0,5 → 1), Estatísticas (0 → 0,5: só descritivas).
Continuam 0,5: Seleção de ativos e M5 (N.10), Qualidade dos dados (M1 sem verificação de lacunas) e PWA (A.10).
Backtesting continua 0 no A.7. Ter métricas implementadas **não** é validação estatística: não há dados reais.

**A.8.1 + A.8.2 (01/12/2026, ainda não publicado):** Backtesting 0 → 0,5 (infraestrutura testada só com dados
sintéticos; A.8.3 bloqueado) ⇒ implementação **19,0 / 22 ≈ 86%**. Validação real continua ≈ 5–10% e validação
estatística continua **0%**: nenhum backtest com dados reais foi executado.
Cálculo detalhado em [reports/A7-RELATORIO.md](reports/A7-RELATORIO.md).

## Decisões pendentes

As 18 decisões da auditoria A.0 rev. 1 continuam registradas em
[audits/A0-auditoria-rev1.md](audits/A0-auditoria-rev1.md#n-decisões-pendentes).
Situação após A.1/A.2:

| # | Decisão | Situação |
|---|---|---|
| N.1 | Regra de entrada, expiração e classificação | **Provisória**: ADR-0003 + metodologia experimental `exp-close-to-close-1candle@1` (ADR-0011); falta a aprovação definitiva |
| N.2 | Módulo de trading real | Isolado e desmontado; falta decidir a remoção |
| N.3 | Binance legado / OTCharts | Inalterados |
| N.4 | Estado do Git | **Resolvido**: clone local em `9144f59` = remoto |
| N.5 | Uso do login da conta real | Pendente (mitigado: PRACTICE verificado) |
| N.6 | Arquitetura da conexão | **Resolvido**: worker JSON-lines (ADR-0001) |
| N.7 | SQLite | **Resolvido no A.7** (ADR-0010, `node:sqlite`) |
| N.8 | Regras M5/M15 (ADX, ATR, faixas de RSI, MACD, M15, aquecimento) | Pendente. A.3/A.4 entregou a matemática validada e os dados para decidir: mínimo de velas para EMA convergida (661 para 1%), finalidade de ADX/ATR, redundância da inclinação M15 |
| N.9 | Expiração | 1 vela mantida (provisória) |
| N.10 | Outros ativos no M5 | Pendente (somente GBPUSD-OTC) |
| N.11 | Payout | Pendente |
| N.12 | Idioma dos motivos | Pendente (motor em inglês; interface em PT-BR) |
| N.13 | Acesso remoto / celular | Pendente (proposta em SECURITY.md) |
| N.14 | npm ou pnpm | npm mantido (lockfiles do npm) |
| N.15 | Remover a carência de 90 s | **Resolvido** |
| N.16 | Painel M5 com o motor novo | **Resolvido** (rotulado experimental) |
| N.17 | Gráfico M5 nativo | **Aprovado** (parecer favorável da engenharia, A.7) |
| N.18 | Coletor CLI | Mantido sem carência; o agendador do backend é a fonte principal |
