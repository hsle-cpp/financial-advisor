<#
.SYNOPSIS
Downloads the local models Anix uses with Ollama, on Windows.

.DESCRIPTION
Windows PowerShell version of scripts/setup-ollama.sh. Pulls gemma4:12b and
nomic-embed-text:latest, then loads gemma4:12b once so the first guided review
does not spend its time budget loading the model. Run it once, with Ollama
running, before .\scripts\start.ps1 local.

.EXAMPLE
powershell -ExecutionPolicy Bypass -File .\scripts\setup-ollama.ps1
#>
[CmdletBinding()]
param()

Set-StrictMode -Version 3.0
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

function Invoke-Native {
    # See start.ps1: rely on the exit code, not on stderr output.
    param([string]$FilePath, [string[]]$Arguments = @(), [switch]$Quiet)
    $ErrorActionPreference = 'Continue'
    if ($Quiet) { & $FilePath @Arguments *> $null } else { & $FilePath @Arguments | Out-Host }
    return $LASTEXITCODE
}

$ollama = Get-Command ollama -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
if (-not $ollama) {
    Write-Host 'Install Ollama from https://ollama.com/download first.'
    exit 1
}
if ((Invoke-Native $ollama.Source @('list') -Quiet) -ne 0) {
    Write-Host 'Start the Ollama app or run ollama serve first.'
    exit 1
}
foreach ($model in 'gemma4:12b', 'nomic-embed-text:latest') {
    if ((Invoke-Native $ollama.Source @('pull', $model)) -ne 0) {
        Write-Host "Could not download $model. Check your network connection and try again."
        exit 1
    }
}
# Warm the model before starting reviews; cold loading counts against their 20 s budget.
$body = '{"model":"gemma4:12b","messages":[],"stream":false,"keep_alive":"10m","options":{"num_ctx":8192}}'
Invoke-RestMethod -Uri 'http://127.0.0.1:11434/api/chat' -Method Post -ContentType 'application/json' -Body $body -TimeoutSec 600 | Out-Null
Write-Host ''
Write-Host 'Ollama is ready. Start Anix with .\scripts\start.ps1 local, then open Insights.'
