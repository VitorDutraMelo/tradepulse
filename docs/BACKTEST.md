# Backtest e coleta histórica (A.8.1 e A.8.2)

> **Estado:** A.8.1 e A.8.2 implementados e testados **somente com dados sintéticos**. **A.8.3 está bloqueado:**
> nenhuma coleta real, nenhuma consulta à IQ Option e nenhum backtest com dados reais sem nova autorização do
> proprietário. Resultados de backtest são **teóricos**: não são operações executadas nem lucro. Decisão: [ADR-0012](adr/0012-backtest-architecture-and-separation.md).

## Fluxo

```
(A.8.2) coletor Python ──▶ arquivo de conjunto (JSONL) ──▶ backtest:import ──▶ backtest.sqlite (separado)
 bloqueado sem flag          tradepulse.backtest.dataset/1     valida, hash, rejeita, lista lacunas
                                                                         │
backtest:run ──▶ replay Python (código de PRODUÇÃO do M1/M5/M15, relógio simulado) ──▶ payloads de produção
             ──▶ parse/extract de strategies.ts (mesmo contrato do ao vivo)
             ──▶ avaliação com a metodologia do A.7 + referências ingênuas + estatística ──▶ relatório MD/JSON
```

## Contratos

| Contrato | Onde | Conteúdo |
|---|---|---|
| `tradepulse.backtest.dataset/1` | `backend/src/modules/backtest/dataset.ts`, `quant-engine/app/backtest/candles.py` | JSONL: 1ª linha manifesto (`sourceKind`, `source`, `symbol`, `timeframe`, `accountMode`, `collectedAt`, …); demais linhas `{"type":"candle","openTime","open","high","low","close","volume"}` |
| `tradepulse.backtest.decision/1` | `quant-engine/app/backtest/replay.py` | `{schema, decisionTime, payload}`: o `payload` é o payload de produção do M1 ou do M5+M15 |
| `tradepulse.backtest.protocol/1` | `backend/src/modules/backtest/protocol.ts` | Protocolo pré-registrado; o SHA-256 dele fica gravado na execução |
| `tradepulse.backtest.result/1` | `backend/src/modules/backtest/engine.ts` | Resumos, sensibilidades, hipóteses, conclusões, avisos |

### Proveniência (obrigatória e imutável)

| `sourceKind` | `source` exigido | Outras exigências | Prefixo do id |
|---|---|---|---|
| `REAL` | `iq_option_demo` | `accountMode = PRACTICE`, `collectedAt` | `ds:` |
| `SYNTHETIC` | `synthetic:<gerador>` | — | `synthetic:` |
| `TEST` | `test:<nome>` | — | `test:` |

O backend (zod + `CHECK` no banco) recusa qualquer combinação diferente. Uma execução não mistura origens.

### Validação de candles (idêntica em Python e TypeScript; teste de paridade)

Rejeitados e contados, **nunca corrigidos**:
- `OPEN_TIME_INVALID`, `OPEN_TIME_NOT_UTC`, `OPEN_TIME_NOT_ALIGNED`;
- `PRICE_NOT_FINITE`, `PRICE_NOT_POSITIVE`, `OHLC_INCONSISTENT`, `VOLUME_INVALID`;
- `NOT_CLOSED_AT_COLLECTION`;
- `CONFLICTING_DUPLICATE` (as duas versões são rejeitadas). Duplicatas idênticas são ignoradas e contadas.

Lacunas são listadas, com a fração do intervalo faltante, e **nunca preenchidas**.

### Identidade

`datasetId` = SHA-256 de esquema + proveniência + ativo + timeframe + candles canônicos. A importação é idempotente.

## Banco separado

`backend/data/backtest/backtest.sqlite` (`BACKTEST_DB_PATH`), fora do Git e fora de pastas sincronizadas.
- Tabela marcadora `backtest_marker`.
- O backend recusa abrir como backtest o arquivo do histórico (mesmo caminho ou tabelas do histórico), e o migrador do histórico recusa o arquivo de backtest.
- Nenhuma tabela, linha ou conclusão é compartilhada com o histórico ao vivo.
- Tabelas: `datasets`, `candles`, `runs`, `run_decisions`. Todas imutáveis por trigger.

## Replay sem look-ahead

- Chama `IqOptionTrendStrategy.analyze` + `signal_to_payload` (M1) e `get_iq_option_demo_m5_signal` +
  `get_iq_option_demo_m15_context(reference_close_time)` + `apply_m15_confirmation` (M5), as mesmas funções do worker ao vivo.
- Relógio simulado = fechamento do candle + 1 s. O provedor de replay só devolve candles fechados até esse instante e respeita os mesmos limites da produção (120 M1; 999 M5/M15).
- Os repositórios de rastreamento ao vivo **não** são usados nem escritos.
- Testes:
  - equivalência com o caminho ao vivo (M1 e M5+M15);
  - invariância (acrescentar candles futuros não altera nenhuma decisão passada);
  - lacunas produzem o mesmo WAIT por dados;
  - o M5 continua restrito a GBPUSD-OTC.

## Avaliação, métricas e protocolo

| Item | Regra |
|---|---|
| Metodologia | `exp-close-to-close-1candle@1` (módulo do A.7): referência = fechamento do candle de decisão; liquidação = fechamento do candle de entrada |
| WAIT | Nunca avaliado (`NOT_APPLICABLE`) |
| Decisão inconsistente | `INVALID` (excluída) |
| Candle de entrada ausente (lacuna) | `UNAVAILABLE` (excluído da taxa; conta para o limite de 5%) |
| Expiração além do fim dos dados | `END_OF_DATA` (excluído; não é falha da fonte) |
| Referências ingênuas | `ALWAYS_CALL`, `ALWAYS_PUT`, `PREVIOUS_CANDLE` (doji = não aplicável), `RANDOM` (semente do protocolo), nos **mesmos** candles e com a **mesma** liquidação |
| Partição | Cronológica; os últimos 30% do intervalo de decisões formam o período de teste |
| Taxa | Favoráveis / (favoráveis + desfavoráveis + empates), com Wilson 95%; também a taxa sem empates |
| Payout | Cenários teóricos `0.85` (principal), `0.80` e `0.90`, nunca chamados de payout histórico real |
| Empate | Configurável: `REFUND` (0) ou `LOSS` (−1). `confirmed: false` é obrigatório no protocolo; os dois modelos são sempre calculados como sensibilidade |
| Valor esperado | `(fav·payout − desf + empates·valorDoEmpate) / avaliados`, rotulado como teórico |
| Hipóteses | Binomial exato unilateral contra o ponto de equilíbrio do payout principal; duas proporções unilateral contra cada referência; correção de Holm |
| Amostra mínima | `ceil(((z₁₋α·√(p₀q₀) + z_poder·√(p₁q₁)) / efeito)²)`: **609** (0.85), 604 (0.80), **613** (0.90) com α = 0,05, poder 80%, efeito +5 pp |
| Conclusões | `SEM_CONCLUSAO_DADOS_NAO_REAIS` (SYNTHETIC/TEST) → `BLOQUEADO_QUALIDADE` (indisponíveis > 5% no teste ou lacunas > 5% de um conjunto) → `INCONCLUSIVO` (n < mínimo) → `SIGNIFICATIVO` / `NAO_SIGNIFICATIVO` |
| Rentabilidade | `profitabilityClaim.allowed = false` sempre (payout é cenário; regra de empate não confirmada) |
| Execução única | Uma execução por protocolo + conjuntos. Para dados **reais**, o período de teste é aberto **uma única vez**, com qualquer protocolo (`HOLDOUT_ALREADY_OPENED`) |
| Travas | Dados reais exigem `--i-authorize-real-backtest`; sem a flag, `REAL_BACKTEST_NOT_AUTHORIZED` |

## Robustez e Strategy Board (A.8)

Resultado `tradepulse.backtest.result/2` (`backend/src/modules/backtest/robustness.ts`). Tudo em unidades de stake
**teóricas** (payout principal, empate do protocolo); amostra insuficiente nunca conta como positiva.

| Análise | Regra |
|---|---|
| Risco | Acumulado, valor esperado, drawdown máximo e maior sequência desfavorável (total e período de teste) |
| Walk-forward | 5 janelas consecutivas sem sobreposição; regra fixa, nunca reajustada (cada janela é fora da amostra). Suficiente ≥ 30 avaliados; `ESTAVEL` só se todas as janelas suficientes (mín. 3) tiverem VE > 0; senão `INSTAVEL` ou `INSUFICIENTE` |
| Sensibilidade | 6 vizinhos um a um dos limites aprovados (ADX 18/22, distância 0,15/0,25 ATR, RSI ±2 pontos) via a **mesma** função de produção com `thresholds` injetados (padrão = `PRODUCTION_THRESHOLDS`, ao vivo inalterado). Só no período de desenvolvimento, ≥ 100 avaliados cada. `PICO_SUSPEITO` se um vizinho cair > 5 pp ou inverter o sinal do VE. Nenhum parâmetro é adotado |
| Bootstrap em blocos | Blocos móveis de ~n^(1/3), 2.000 reamostragens, semente do protocolo, n ≥ 30: p5/mediana/p95 do acumulado, drawdown mediana/p95/p99, P(acumulado < 0) |
| Estado | `BLOQUEADA` (sem dados reais ou qualidade) → `INCONCLUSIVA` (teste < amostra mínima) → `VALIDADA` (H_BREAK_EVEN significativo com Holm **e** walk-forward estável **e** sensibilidade estável **e** p5 do bootstrap > 0) ou `EXPERIMENTAL` |

`GET /api/v1/strategy-board` (somente leitura; abre o `backtest.sqlite` em modo leitura e não o cria) mostra a única
estratégia (M5 GBPUSD-OTC + M15, versão atual) e o **último backtest REAL da mesma versão**; execuções sintéticas ou de
teste nunca alimentam o board. Tela **Estratégia** no frontend.

## Coletor histórico (A.8.2) — construído, testado, **desligado**

`python -m app.cli.collect_iq_option_history` (em `quant-engine/`):
- **Trava:** sem `--i-authorize-real-iq-option-read` sai com código 3 (`COLLECTION_NOT_AUTHORIZED`) **antes** de ler credenciais ou abrir conexão.
- Somente leitura: `IqSession.fetch_candles(..., end_time=…)`, a mesma sessão com PRACTICE verificado. O padrão `end_time = agora` do ao vivo não mudou.
- Pagina para trás (até 1.000 por pedido), com ritmo mínimo de 0,5 s (padrão 2 s), até 500 pedidos por execução, 3 erros seguidos e espera de 10 s.
- O estado é gravado após cada página: a coleta é **retomável** sem duplicar.
- Modo `measure-depth`: mede até onde a fonte responde **sem guardar nem fabricar** candles.
- Candles inválidos são rejeitados e contados. Página impossível de ler para de forma retomável (`PAGE_PARSE_ERROR`).
- Lacunas são listadas no manifesto. Logs em JSON sem credenciais (redação).
- Nada roda ao importar o módulo, ao iniciar o backend ou por agendamento. Não há rota HTTP.

## Comandos locais (somente dados sintéticos)

Na pasta `backend/` (Windows: `QUANT_ENGINE_PYTHON` aponta para o Python do `.venv`):

```powershell
npm run backtest:demo
```

Gera conjuntos sintéticos determinísticos, importa num banco **de demonstração** próprio
(`data/backtest/synthetic-demo/`), roda M1 e M5 e grava relatórios marcados como sintéticos. Nenhuma consulta à IQ Option.

Também é possível usar os comandos isolados com um arquivo sintético:

```powershell
cd ..\quant-engine; .\.venv\Scripts\python.exe -m app.backtest.synthetic --symbol EURUSD-OTC --timeframe 1m --count 1500 --end 2026-11-30T00:00:00Z --seed 11 --out ..\backend\data\backtest\eurusd-1m.jsonl; cd ..\backend
npm run backtest:import -- --file data/backtest/eurusd-1m.jsonl --db data/backtest/synthetic.sqlite
npm run backtest:run -- --strategy M1 --datasets <datasetId> --db data/backtest/synthetic.sqlite
```

## Fora deste escopo

- Rotas HTTP e frontend do backtest (relatórios MD/JSON bastam).
- Execução do coletor e backtest real (A.8.3).
- Registros legados do Python (WIN/LOSS).
