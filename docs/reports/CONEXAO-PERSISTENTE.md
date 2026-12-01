# Relatório — conexão persistente, cofre de credenciais e diagnóstico

_01/12/2026._

## Entregue

| Item | Estado |
|---|---|
| Windows Credential Manager (`keyring`) + comando `manage_iq_option_credentials` | Implementado e testado (cofre falso) |
| Sessão única com lock, reutilização, backoff, rate limit, limite de reconexões, parada em login recusado e em modo ≠ PRACTICE, reconfirmação de PRACTICE | Implementado e testado |
| Limite de reinícios do worker no Node | Implementado e testado |
| `GET /api/v1/iq-option/demo/connection` (somente leitura) | Implementado e testado |
| Tela **Conexão** no frontend | Implementado, testado e verificado visualmente (estado real "credenciais ausentes") |
| A.8.3 (coleta e backtest real) | Preparado, **não executado** |

## O que não foi validado

Nenhum login real foi feito: o ambiente de desenvolvimento em nuvem não alcança `iqoption.com` (bloqueio de rede)
e nenhuma pasta do computador do proprietário estava conectada por Remote Control. Login PRACTICE, leitura de
candles, reconexão real e painel conectado dependem da validação no Windows ([TESTING.md](../TESTING.md)).

## Evidência visual

Backend local sem credenciais e com o cofre desligado; o painel pediu uma análise, o worker iniciou e informou
`CREDENTIALS_MISSING` sem nenhuma conexão:

![Tela Conexão](assets/conexao/painel-sem-credenciais.png)

## Limitações

- Um estado parado (login recusado, PRACTICE não confirmado, limite) só é liberado reiniciando o backend.
- A reconfirmação de PRACTICE lê o perfil já carregado pela biblioteca; não é uma nova consulta ao servidor.
- A classificação de recusa (JSON = autenticação; texto = rede; "429/too many" = limite) segue o comportamento da
  versão fixada da `iqoptionapi` e precisa ser confirmada com respostas reais.
