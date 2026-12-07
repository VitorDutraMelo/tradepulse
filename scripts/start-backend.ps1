<#
.SYNOPSIS
  Inicia o backend TradePulse local (somente 127.0.0.1, somente PRACTICE).

.DESCRIPTION
  - Usa bancos fora do repositorio e fora do OneDrive (%LOCALAPPDATA%\TradePulse),
    a menos que HISTORY_DB_PATH / BACKTEST_DB_PATH ja estejam definidos.
  - Nunca le, pede, grava ou imprime credenciais. O backend obtem a credencial
    PRACTICE do Gerenciador de Credenciais do Windows (ou das variaveis do
    terminal) somente quando o painel pede a primeira analise.
  - Nao envia ordens e nao usa conta REAL.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File scripts\start-backend.ps1
#>
[CmdletBinding()]
param([switch]$Install)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$backend = Join-Path $root 'backend'
$engine = Join-Path $root 'quant-engine'

if (-not (Get-Command node -ErrorAction SilentlyContinue)) { throw 'Node.js nao encontrado. Instale o Node 22+ e abra um novo terminal.' }

$python = Join-Path $engine '.venv\Scripts\python.exe'
if (-not $env:QUANT_ENGINE_PYTHON) { $env:QUANT_ENGINE_PYTHON = $python }
if (-not (Test-Path $env:QUANT_ENGINE_PYTHON)) {
  Write-Warning "Python do quant-engine nao encontrado. Crie o venv:`n  cd quant-engine; py -3.14 -m venv .venv; .\.venv\Scripts\python.exe -m pip install -e "".[dev]"""
}

$data = Join-Path $env:LOCALAPPDATA 'TradePulse'
if (-not $env:HISTORY_DB_PATH) { $env:HISTORY_DB_PATH = Join-Path $data 'history\tradepulse.sqlite' }
if (-not $env:BACKTEST_DB_PATH) { $env:BACKTEST_DB_PATH = Join-Path $data 'backtest\backtest.sqlite' }
if (-not $env:COLLECTION_DIR) { $env:COLLECTION_DIR = Join-Path $data 'collect' }
New-Item -ItemType Directory -Force -Path (Split-Path $env:HISTORY_DB_PATH), (Split-Path $env:BACKTEST_DB_PATH) | Out-Null

# Somente a ORIGEM da credencial (nunca o valor).
$source = if ($env:IQ_OPTION_DEMO_EMAIL -and $env:IQ_OPTION_DEMO_PASSWORD) { 'variaveis deste terminal' } else { 'Gerenciador de Credenciais do Windows (se salvo)' }

Push-Location $backend
try {
  if ($Install -or -not (Test-Path 'node_modules')) { npm ci; if ($LASTEXITCODE -ne 0) { throw 'npm ci falhou.' } }
  Write-Host "TradePulse backend -> http://127.0.0.1:3001  (PRACTICE apenas, sem ordens)"
  Write-Host "Historico : $env:HISTORY_DB_PATH"
  Write-Host "Backtest  : $env:BACKTEST_DB_PATH"
  Write-Host "Credencial: $source"
  Write-Host "Diagnostico: http://127.0.0.1:3001/api/v1/diagnostics   (Ctrl+C para parar)"
  npm run dev
} finally {
  Pop-Location
}
