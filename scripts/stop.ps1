<#
.SYNOPSIS
Stops the Anix API and web app started by scripts\start.ps1.

.DESCRIPTION
Windows PowerShell version of scripts/stop.sh. Reads the process IDs in .run\,
checks that each one still belongs to the Anix API (uvicorn) or web app (vite),
and stops it with its child processes. Processes that start.ps1 did not start
are left alone. The logs in .run\ are kept.

.EXAMPLE
powershell -ExecutionPolicy Bypass -File .\scripts\stop.ps1
#>
[CmdletBinding()]
param()

Set-StrictMode -Version 3.0
$ErrorActionPreference = 'Stop'
$runDir = Join-Path (Split-Path -Parent $PSScriptRoot) '.run'

function Stop-Recorded([string]$Name, [string]$PidFile, [string]$Expected) {
    if (-not (Test-Path -LiteralPath $PidFile)) { return }
    $text = Get-Content -LiteralPath $PidFile -Raw
    $id = 0
    if ($text -and [int]::TryParse($text.Trim(), [ref]$id)) {
        $process = Get-CimInstance -ClassName Win32_Process -Filter "ProcessId = $id" -ErrorAction SilentlyContinue
        if ($process) {
            if ($process.CommandLine -and $process.CommandLine.Contains($Expected)) {
                # /T also stops the children: uvicorn's reload worker and Vite's
                # esbuild service. Killing only the parent would leave them running.
                $ErrorActionPreference = 'Continue'
                & taskkill.exe /PID $id /T /F *> $null
                Write-Host "Stopped $Name ($id)."
            } else {
                [Console]::Error.WriteLine("Skipped $Name PID $id because it belongs to another process.")
            }
        }
    }
    Remove-Item -LiteralPath $PidFile -Force
}

Stop-Recorded 'web app' (Join-Path $runDir 'web.pid') 'vite'
Stop-Recorded 'API' (Join-Path $runDir 'api.pid') 'uvicorn'
if (-not (Test-Path -LiteralPath (Join-Path $runDir 'web.pid')) -and -not (Test-Path -LiteralPath (Join-Path $runDir 'api.pid'))) {
    Write-Host 'Anix startup processes are stopped.'
}
