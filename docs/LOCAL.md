# Operação local

Como subir o TradePulse no próprio computador, entender o estado da conexão e saber o que falta para validar a
estratégia. Somente **PRACTICE**; o TradePulse **não envia ordens** e **não usa conta REAL**.

## 1. Uma vez: instalar e salvar a credencial PRACTICE

```powershell
cd quant-engine
py -3.14 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -e ".[dev]"
.\.venv\Scripts\python.exe -m app.cli.manage_iq_option_credentials set     # digitação oculta; não conecta
.\.venv\Scripts\python.exe -m app.cli.manage_iq_option_credentials status  # mostra só "salvo: sim/não"
cd ..
```

A senha fica no **Gerenciador de Credenciais do Windows**. Nunca a coloque em `.env`, em arquivos do repositório, no
chat, em capturas de tela ou em parâmetros de linha de comando. Os scripts abaixo **não leem nem imprimem**
credenciais: o backend só consulta o cofre quando o painel pede a primeira análise.

## 2. Iniciar (dois terminais)

```powershell
powershell -ExecutionPolicy Bypass -File scripts\start-backend.ps1
```

```powershell
powershell -ExecutionPolicy Bypass -File scripts\start-frontend.ps1
```

Abra `http://127.0.0.1:5173`. Na primeira execução os scripts rodam `npm ci` (ou use `-Install`). O backend guarda
histórico e backtest em `%LOCALAPPDATA%\TradePulse` (fora do OneDrive), a menos que `HISTORY_DB_PATH`,
`BACKTEST_DB_PATH` ou `COLLECTION_DIR` já estejam definidos. Linux/macOS: `scripts/start-backend.sh` e
`scripts/start-frontend.sh`.

## 3. Entender o estado: aba **Diagnóstico**

Lê apenas o estado local do backend (`GET /api/v1/diagnostics`); não faz login, não consulta a IQ Option e não
envia nada. Mostra:

| Bloco | O que indica |
|---|---|
| Backend | no ar / fora do ar, tempo ativo, histórico ativo ou não |
| Motor Python | executável e pasta do `quant-engine` encontrados; estado do processo do gateway |
| IQ Option | estado da conexão, PRACTICE confirmado ou não, **origem** da credencial (nunca o valor), motivo do bloqueio |
| Coleta histórica | nenhuma, em andamento, parada (retomável), concluída ou interrompida — só contagens |
| Estratégia | versão, ativo, estado do Strategy Board (`BLOQUEADA`, `INCONCLUSIVA`, `EXPERIMENTAL`, `VALIDADA`) |
| O que falta para validar | checklist em ordem; o primeiro item não concluído é o **próximo bloqueio** |

Avisos exibidos quando se aplicam: backend fora do ar, motor Python ausente, sem conexão PRACTICE, coleta em
andamento, sem dados reais, backtest inconclusivo, estratégia bloqueada, critérios não atendidos e banco em pasta
sincronizada. "—" significa valor ausente; nada é preenchido com dados fictícios.

A sessão só começa quando o **Painel** pede uma análise. Se a IQ Option recusar o login ou o PRACTICE não for
confirmado, a sessão para e **não tenta de novo sozinha**: corrija a causa e reinicie o backend.

## 4. Testes

```powershell
powershell -ExecutionPolicy Bypass -File scripts\test-all.ps1           # pytest, ruff, backend e frontend
powershell -ExecutionPolicy Bypass -File scripts\smoke.ps1              # com o backend já iniciado
```

`test-all` desliga o cofre de credenciais (`IQ_OPTION_CREDENTIAL_STORE=off`) e não acessa a IQ Option. O smoke
(`npm run smoke` em `backend/`) verifica `health`, `connection`, `strategy-board`, `diagnostics` e as falhas
esperadas (rota desconhecida 404, escrita recusada, pedido inválido 400, nenhuma rota REAL). Linux/macOS:
`scripts/test-all.sh [--smoke]` e `scripts/smoke.sh`.

## 5. O que depende da validação PRACTICE real

Login PRACTICE com a credencial do cofre, leitura real de candles, coleta histórica (exige autorização expressa do
proprietário), backtest REAL e, só então, as etapas de amostra e critérios estatísticos. Até lá o Strategy Board
permanece **BLOQUEADA** — esse é o estado correto, não uma falha.
