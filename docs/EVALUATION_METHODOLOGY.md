# Metodologia de avaliação experimental (A.7)

> **Experimental e provisória.** A regra financeira definitiva de entrada, expiração e classificação é a
> decisão **N.1**, ainda pendente. Os resultados abaixo são **teóricos**: não são operações executadas, não
> são lucro e não constituem validação estatística. Decisão: [ADR-0011](adr/0011-experimental-evaluation-and-settlement.md).

## Versão atual: `exp-close-to-close-1candle@1`

| Item | Definição |
|---|---|
| Preço de referência | Fechamento do candle de referência (= entrada teórica, ADR-0003) |
| Preço de liquidação | Fechamento do candle de entrada: abre na entrada teórica e fecha na expiração teórica |
| CALL | **FAVORABLE** se liquidação > referência; **UNFAVORABLE** se liquidação < referência |
| PUT | **FAVORABLE** se liquidação < referência; **UNFAVORABLE** se liquidação > referência |
| Empate | **DRAW** se liquidação = referência |
| Fonte | Candles fechados da IQ Option PRACTICE, pelo mesmo gateway e cache do motor (`data_source = iq_option_demo:closed_candles`) |

A versão fica gravada em cada avaliação (`evaluations.methodology_version`). Métricas e consultas nunca
misturam versões diferentes. Uma mudança de regra exige uma nova versão.

## O que nunca é avaliado

| Caso | Estado / status | Entra na taxa? |
|---|---|---|
| WAIT (qualquer causa) | `NOT_APPLICABLE` | Não |
| Candidato publicado após a tolerância | `CANDIDATE_LATE` → `EXPIRED`, `EXCLUDED_LATE` | Não |
| Publicação inválida | `INVALID`, `EXCLUDED_INVALID` | Não |
| Candle de liquidação não obtido | `EVALUATED` com `UNAVAILABLE` | Não |
| Ainda antes da expiração | `CANDIDATE_PUBLISHED` / `AWAITING_EVALUATION`, `PENDING` | Não |

Dados insuficientes nunca viram resultado desfavorável. Um resultado indisponível continua indisponível.

## Integridade

- A avaliação só acontece **depois** da expiração e de uma margem (`graceMs`, 3 s).
- O candle de liquidação tem de ser exatamente o candle de entrada (abertura = entrada teórica) e estar fechado (fechamento = expiração ≤ instante da avaliação). Qualquer outro candle é recusado.
- O candidato foi gerado antes; a avaliação não altera a análise original, só acrescenta um evento e uma avaliação.
- Uma análise é avaliada no máximo uma vez por metodologia (restrição do banco).
- Não há escolha de preço: a regra é fixa e registrada.

## Liquidação automática experimental (`SettlementService`)

| Parâmetro | Padrão | Comportamento |
|---|---|---|
| `SETTLEMENT_MODE` | `experimental` | `off` desliga a liquidação; os candidatos ficam `AWAITING_EVALUATION` |
| Intervalo | 15 s | Uma passada sequencial; passadas nunca se sobrepõem |
| Margem após a expiração | 3 s | A IQ publica o candle fechado com atraso |
| Novas tentativas | 5 s, 10 s, 30 s, 60 s, 120 s, 300 s | Cada tentativa é registrada em `settlement_attempts` |
| Candle ausente com candles posteriores | 10 min | Vira `UNAVAILABLE` (lacuna da fonte) |
| Tempo máximo pendente | 24 h | Vira `UNAVAILABLE` (fonte fora do ar ou backend desligado) |
| Histórico recuperável | 999 candles | Entrada mais antiga vira `UNAVAILABLE` |

Erros da fonte (desconexão) **não** viram resultado: o candidato continua pendente até o tempo máximo.
Depois de um reinício, os pendentes são carregados do banco e tentados imediatamente.

## Métricas descritivas

Por **estratégia + versão** e por metodologia (`GET /history/metrics`):

- amostra: total, CALL, PUT, WAIT, candidatos no prazo, atrasados, inválidos, aguardando avaliação;
- resultados: favoráveis, desfavoráveis, empates, indisponíveis;
- **taxa teórica favorável experimental** = FAVORABLE / (FAVORABLE + UNFAVORABLE + DRAW), somente entre
  candidatos no prazo com resultado teórico. Sempre acompanhada de numerador, denominador, exclusões e
  intervalo de Wilson 95%. Com denominador zero o valor é `null` ("Indisponível"), **nunca 0%**;
- atraso de publicação: contagem, média, mediana, p90, p95, p99 e máximo;
- causas de WAIT por categoria e por regra.

O painel marca amostras com menos de 30 avaliações como "muito pequena" e com menos de 300 como "pequena".
Nenhuma métrica é validação estatística; isso é escopo do A.8 (amostra suficiente, separação cronológica e
comparação com referências).

## Decisões

| Decisão | Situação |
|---|---|
| Metodologia `exp-close-to-close-1candle@1` | **Provisória** (experimental, ativada para gerar dados) |
| Empate contado no denominador | **Provisória** |
| Atrasados e inválidos fora da taxa | **Aprovada** pelas diretrizes do A.7 |
| Regra financeira definitiva (N.1) | **Pendente** |
