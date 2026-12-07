<#
.SYNOPSIS
  Verificacao completa antes de cada commit (CLAUDE.md): quant-engine,
  backend e frontend. Nao conecta a IQ Option e nao usa credenciais.

.PARAMETER Smoke
  Tambem roda o smoke test contra um backend JA iniciado (scripts\start-backend.ps1).
#>
[CmdletBinding()]
param([switch]$Smoke)

$root = Split-Path -Parent $PSScriptRoot
$python = Join-Path $root 'quant-engine\.venv\Scripts\python.exe'
$results = [ordered]@{}

function Step([string]$name, [string]$dir, [scriptblock]$command) {
  Push-Location (Join-Path $root $dir)
  try {
    Write-Host "`n=== $name ===" -ForegroundColor Cyan
    & $command
    $results[$name] = ($LASTEXITCODE -eq 0)
  } catch {
    Write-Host $_ -ForegroundColor Red
    $results[$name] = $false
  } finally {
    Pop-Location
  }
}

# Nenhum teste deve ler o Gerenciador de Credenciais real.
$env:IQ_OPTION_CREDENTIAL_STORE = 'off'

Step 'quant-engine pytest' 'quant-engine' { & $python -m pytest -q }
Step 'quant-engine ruff' 'quant-engine' { & $python -m ruff check . }
Step 'backend test' 'backend' { npm test }
Step 'backend typecheck' 'backend' { npm run typecheck }
Step 'backend build' 'backend' { npm run build }
Step 'frontend test' 'frontend' { npm test }
Step 'frontend typecheck' 'frontend' { npm run typecheck }
Step 'frontend build' 'frontend' { npm run build }
if ($Smoke) { Step 'smoke (backend em execucao)' 'backend' { npm run smoke } }

Remove-Item Env:IQ_OPTION_CREDENTIAL_STORE -ErrorAction SilentlyContinue

Write-Host "`n=== Resumo ===" -ForegroundColor Cyan
$failed = 0
foreach ($entry in $results.GetEnumerator()) {
  if ($entry.Value) { Write-Host ("  OK    " + $entry.Key) -ForegroundColor Green }
  else { Write-Host ("  FALHA " + $entry.Key) -ForegroundColor Red; $failed++ }
}
exit [int]($failed -gt 0)
