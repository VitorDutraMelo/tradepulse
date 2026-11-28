# ADR-0009 — Registro do ciclo de vida das análises

- **Data:** 28/11/2026 · **Estado:** Aceita (A.5) · **Bloco:** A.5/A.6

## Contexto

Até A.4 a publicação de uma análise vivia só na memória da inscrição. Uma reanálise do mesmo candle
(por exemplo, depois de reiniciar o backend) recebia um novo horário de publicação e, portanto, uma
nova validade. Não havia identidade estável, histórico de estados nem contrato de avaliação.

## Decisão

1. `AnalysisLifecycleRegistry` no backend, independente do motor Python.
2. Identidade `estratégia@versão:ATIVO:timeframe:abertura`. Registro idempotente: a primeira publicação vence.
3. Máquina de estados com transições declaradas (`LIFECYCLE_TRANSITIONS`), histórico somente de acréscimo e rejeição de transições retroativas.
4. Persistência como log de eventos JSON-lines, reaplicado na inicialização. SQLite continua pendente (N.7); o formato de evento facilita a migração no A.7.
5. Estado do agendador (`cycle.phase`) separado do estado da análise (`lifecycle.state`). Direção separada do estado.
6. A validade exibida usa o atraso do primeiro registro.

## Consequências

- Atualizar o frontend ou reiniciar o backend não cria análises novas nem reinicia a validade.
- `AWAITING_EVALUATION` fica parado até o A.7 implementar a liquidação automática.
- O log cresce sem limite (um evento por análise e transição). A rotação fica para o A.7/A.10.
- Coleta e análise são uma única fase, porque acontecem na mesma requisição do worker.
