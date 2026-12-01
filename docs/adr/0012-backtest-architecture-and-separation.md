# ADR-0012 — Arquitetura do backtest e separação dos dados

- **Data:** 01/12/2026 · **Estado:** Aceita para A.8.1/A.8.2; A.8.3 bloqueado · **Bloco:** A.8

## Contexto

O A.8 precisa medir as estratégias existentes sem reimplementá-las, sem look-ahead e sem misturar dados de
backtest com o histórico ao vivo. As decisões aprovadas pelo proprietário fixam: fonte futura única (IQ Option
PRACTICE), banco separado, protocolo pré-registrado, payout como cenário e regra de empate não confirmada.

## Decisão

1. **Replay em Python com as funções de produção** (M1, M5 e M15), um provedor limitado ao relógio simulado e os mesmos limites de leitura. O replay emite o payload de produção.
2. **O backend valida e extrai** esse payload com `strategies.ts` (mesmo contrato do ao vivo) e avalia com o módulo de metodologia do A.7. Há uma única implementação da estratégia, do contrato e da avaliação.
3. **Banco separado** `backtest.sqlite` com migrações próprias, tabela marcadora, travas nos dois sentidos e imutabilidade por trigger.
4. **Proveniência** `REAL`/`SYNTHETIC`/`TEST` obrigatória e imutável; conclusões estatísticas só para `REAL`.
5. **Protocolo** versionado e com hash; execução única por protocolo + dados; para dados reais, o período de teste é aberto uma vez.
6. **Coletor** no gateway existente (`end_time` opcional na sessão, padrão inalterado), manual, retomável e travado por flag.
7. Sem rotas HTTP nem frontend nesta fase.

## Consequências

- Uma mudança nas estratégias aparece no backtest sem duplicação de código.
- A paridade das regras de validação entre Python e TypeScript é garantida por teste.
- O A.8.3 exige uma decisão explícita: rodar o coletor e o backtest com a flag de autorização.
- Risco conhecido: o M5 gera poucos candidatos. Na demonstração sintética, 1.300 decisões produziram 17 avaliados, muito abaixo dos 609 exigidos.
