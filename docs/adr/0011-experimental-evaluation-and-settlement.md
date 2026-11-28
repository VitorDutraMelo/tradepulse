# ADR-0011 — Avaliação teórica experimental e liquidação automática

- **Data:** 28/11/2026 · **Estado:** Aceita como **experimental** (A.7); a regra definitiva continua em N.1 · **Bloco:** A.7

## Contexto

O A.5 deixou os candidatos em `AWAITING_EVALUATION`, com o contrato `evaluate()` pronto e sem
liquidação. O A.7 pede uma infraestrutura configurável, vinculada a uma versão de metodologia,
sem apresentar resultados como operações ou lucro.

## Decisão

1. Metodologia `exp-close-to-close-1candle@1` (fechamento do candle de referência × fechamento do candle de entrada).
2. Resultados `FAVORABLE`, `UNFAVORABLE`, `DRAW` (teóricos) e `UNAVAILABLE`. Os nomes WIN/LOSS do contrato do A.5 foram trocados para não sugerir ganho financeiro. Essa mudança é incompatível, mas nenhum resultado havia sido produzido com os nomes antigos.
3. `SettlementService` ativo por padrão em modo `experimental` (`SETTLEMENT_MODE=off` desliga): usa o gateway e o cache existentes, nunca avalia antes da expiração, registra tentativas e transforma ausências prolongadas em `UNAVAILABLE`.
4. Uma avaliação por análise e metodologia (restrição do banco).
5. Taxa favorável experimental com denominador explícito, exclusões e intervalo de Wilson; amostra vazia = indisponível.

## Consequências

- A partir do A.7 o histórico acumula resultados teóricos para o A.8.
- Mudar a regra exige uma nova versão de metodologia; resultados antigos não são reescritos.
- Empate no denominador é uma escolha provisória, documentada em EVALUATION_METHODOLOGY.md.
