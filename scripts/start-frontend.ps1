<#
.SYNOPSIS
  Inicia o painel TradePulse (Vite) em http://127.0.0.1:5173.
  O painel so le o backend local; nao recebe credenciais e nao envia ordens.
#>
[CmdletBinding()]
param([switch]$Install)

$ErrorActionPreference = 'Stop'
$frontend = Join-Path (Split-Path -Parent $PSScriptRoot) 'frontend'
if (-not (Get-Command node -ErrorAction SilentlyContinue)) { throw 'Node.js nao encontrado.' }

Push-Location $frontend
try {
  if ($Install -or -not (Test-Path 'node_modules')) { npm ci; if ($LASTEXITCODE -ne 0) { throw 'npm ci falhou.' } }
  Write-Host 'TradePulse painel -> http://127.0.0.1:5173  (aba Diagnostico mostra o estado local)'
  npm run dev
} finally {
  Pop-Location
}
