# ADR-0010 — Histórico em SQLite com `node:sqlite`

- **Data:** 28/11/2026 · **Estado:** Aceita (A.7); resolve N.7 · **Bloco:** A.7

## Contexto

O A.5 guardava o ciclo de vida em um log JSON-lines. O A.7 precisa de persistência transacional,
identidade única, índices, migrações, concorrência, recuperação e consultas eficientes. A engenharia
recomendou SQLite, desde que compatível com Windows, Linux e a arquitetura existente.

## Alternativas avaliadas

| Opção | Prós | Contras |
|---|---|---|
| **`node:sqlite` (escolhida)** | Faz parte do Node; nenhuma compilação nativa; mesma API no Windows e no Linux; transações síncronas simples | Marcado como experimental no Node 22 (aviso no console); exige Node ≥ 22.16 |
| `better-sqlite3` | Maduro e rápido | Módulo nativo: depende de binários pré-compilados para cada versão do Node; risco de compilação (Visual Studio) no Windows |
| `sqlite3` do Python | Biblioteca padrão | O ciclo de vida e as publicações vivem no backend Node; dividir a escrita entre processos aumentaria a complexidade |
| Continuar em JSON-lines | Simples | Sem transações, índices, consultas ou concorrência |

## Decisão

SQLite via `node:sqlite` no backend, arquivo `data/history/tradepulse.sqlite`, WAL, migrações
versionadas com checksum, `BEGIN IMMEDIATE` para escrita, triggers para imutabilidade.

## Consequências

- Nenhuma dependência nova instalada.
- `engines.node >= 22.16` no backend. O proprietário usa Node 24.21.
- Se a API `node:sqlite` mudar numa versão futura do Node, o impacto fica restrito a `database.ts` e `sqlite-lifecycle-store.ts`.
- O log JSON-lines do A.5 vira fonte de importação (somente leitura).
