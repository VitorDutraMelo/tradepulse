<#
.SYNOPSIS
  Smoke test contra o backend local JA em execucao (somente GET e tentativas
  de escrita que devem ser recusadas). Nao conecta a IQ Option.
#>
param([string]$BaseUrl = 'http://127.0.0.1:3001')
$env:SMOKE_BASE_URL = $BaseUrl
Push-Location (Join-Path (Split-Path -Parent $PSScriptRoot) 'backend')
try { npm run smoke; exit $LASTEXITCODE } finally { Pop-Location }
