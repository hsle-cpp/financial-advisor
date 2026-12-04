<#
.SYNOPSIS
Starts the Anix API and web app on Windows.

.DESCRIPTION
Windows PowerShell version of scripts/start.sh. The first run creates .venv and
installs the Python and frontend dependencies. It then starts the API on
http://127.0.0.1:8080 and the web app on http://127.0.0.1:5173/ in the
background. Logs and process IDs go to .run\. Stop both with scripts\stop.ps1.

The API uses data\anix-dev.sqlite3 unless ANIX_DB_PATH is set.

The optional argument picks the AI mode: mock (the default), offline, or local.
See "Choose an AI mode" in README.md. The bash spellings --mock, --offline, and
--local work too, as does -Mode local.

.EXAMPLE
powershell -ExecutionPolicy Bypass -File .\scripts\start.ps1

.EXAMPLE
powershell -ExecutionPolicy Bypass -File .\scripts\start.ps1 --local
#>

# No param block: Windows PowerShell would reject the bash-style --local as an
# unknown parameter when the script runs with -File, so the argument is read here.
$modeArguments = @($args)
if ($modeArguments.Count -eq 2 -and $modeArguments[0] -eq '-Mode') { $modeArguments = @($modeArguments[1]) }

Set-StrictMode -Version 3.0
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

$root = Split-Path -Parent $PSScriptRoot
$runDir = Join-Path $root '.run'
$frontend = Join-Path $root 'frontend'
$venv = Join-Path $root '.venv'
$venvPython = Join-Path $venv 'Scripts\python.exe'
$viteScript = Join-Path $frontend 'node_modules\vite\bin\vite.js'
$apiLog = Join-Path $runDir 'api.log'
$webLog = Join-Path $runDir 'web.log'
$apiPid = Join-Path $runDir 'api.pid'
$webPid = Join-Path $runDir 'web.pid'

function Write-Failure([string]$Message) {
    [Console]::Error.WriteLine($Message)
}

function Invoke-Native {
    # Runs a program and returns its exit code. Windows PowerShell can turn a
    # program's stderr output into a terminating error when ErrorActionPreference
    # is Stop, so relax it here and rely on the exit code instead.
    param([string]$FilePath, [string[]]$Arguments = @(), [switch]$Quiet)
    $ErrorActionPreference = 'Continue'
    if ($Quiet) { & $FilePath @Arguments *> $null } else { & $FilePath @Arguments | Out-Host }
    return $LASTEXITCODE
}

function Find-Python {
    # Returns a Python 3.11+ interpreter path. The python3 and python commands in
    # WindowsApps only open the Microsoft Store, so they are skipped.
    $candidates = @(
        @{ Name = 'py'; Prefix = @('-3') },
        @{ Name = 'python'; Prefix = @() },
        @{ Name = 'python3'; Prefix = @() }
    )
    foreach ($candidate in $candidates) {
        $command = Get-Command $candidate.Name -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
        if (-not $command -or $command.Source -like '*\WindowsApps\*') { continue }
        $arguments = $candidate.Prefix + @('-c', 'import sys; print(sys.executable) if sys.version_info >= (3, 11) else sys.exit(1)')
        $ErrorActionPreference = 'Continue'
        $output = & $command.Source @arguments 2>$null
        if ($LASTEXITCODE -eq 0 -and $output) { return ([string]($output | Select-Object -Last 1)).Trim() }
    }
    return $null
}

function Test-PortInUse([int]$Port) {
    $client = New-Object System.Net.Sockets.TcpClient
    try {
        $attempt = $client.BeginConnect('127.0.0.1', $Port, $null, $null)
        return ($attempt.AsyncWaitHandle.WaitOne(300) -and $client.Connected)
    } catch {
        return $false
    } finally {
        $client.Close()
    }
}

function Get-HttpStatus([string]$Url) {
    try {
        return [int](Invoke-WebRequest -Uri $Url -UseBasicParsing -TimeoutSec 2).StatusCode
    } catch [System.Net.WebException] {
        if ($_.Exception.Response) { return [int]$_.Exception.Response.StatusCode }
        return 0
    } catch {
        return 0
    }
}

function Start-Background([string]$WorkingDirectory, [string]$CommandLine, [string]$LogFile, [string]$PidFile) {
    # cmd.exe sends stdout and stderr to one log, like nohup in start.sh. With /s,
    # cmd removes only the outer quotes, so quoted paths may contain spaces.
    $arguments = '/d /s /c "' + $CommandLine + ' > "' + $LogFile + '" 2>&1"'
    $process = Start-Process -FilePath $env:ComSpec -ArgumentList $arguments -WorkingDirectory $WorkingDirectory -WindowStyle Hidden -PassThru
    Set-Content -LiteralPath $PidFile -Value $process.Id -Encoding Ascii
    return $process
}

$aiMode = if ($modeArguments.Count -eq 0) { 'mock' } elseif ($modeArguments.Count -eq 1) { ([string]$modeArguments[0]).TrimStart('-').ToLowerInvariant() } else { '' }
if ($aiMode -notin @('mock', 'offline', 'local')) {
    Write-Failure 'Usage: .\scripts\start.ps1 [mock|offline|local]'
    exit 2
}

$python = Find-Python
if (-not $python) {
    Write-Failure 'Python 3.11+ is required. Install it from https://www.python.org/downloads/ and run this script again.'
    exit 1
}
$node = Get-Command node -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
$npm = Get-Command npm.cmd -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
if (-not $node -or -not $npm) {
    Write-Failure 'Node.js and npm are required. Install them from https://nodejs.org/ and run this script again.'
    exit 1
}

if ((Test-Path -LiteralPath $apiPid) -or (Test-Path -LiteralPath $webPid)) {
    Write-Failure 'Anix has startup PID files. Run .\scripts\stop.ps1 first.'
    exit 1
}
foreach ($port in 8080, 5173) {
    if (Test-PortInUse $port) {
        Write-Failure "Port $port is already in use. Stop the existing server before starting Anix."
        exit 1
    }
}

if (-not (Test-Path -LiteralPath $venvPython)) {
    if (Test-Path -LiteralPath $venv) {
        Write-Failure '.venv exists but has no Scripts\python.exe. It was probably created on macOS, Linux, or WSL, or its creation failed. Delete .venv and run this script again.'
        exit 1
    }
    Write-Host 'Creating .venv...'
    if ((Invoke-Native $python @('-m', 'venv', $venv)) -ne 0) {
        Write-Failure 'Could not create .venv.'
        exit 1
    }
}
if ((Invoke-Native $venvPython @('-c', 'import fastapi, uvicorn') -Quiet) -ne 0) {
    Write-Host 'Installing Python dependencies...'
    $requirements = Join-Path $root 'python_backend\requirements.txt'
    $constraints = Join-Path $root 'python_backend\constraints.txt'
    if ((Invoke-Native $venvPython @('-m', 'pip', 'install', '-r', $requirements, '-c', $constraints)) -ne 0) {
        Write-Failure 'Installing Python dependencies failed. Check your Python version and network connection, then run this script again.'
        exit 1
    }
}
if (-not (Test-Path -LiteralPath $viteScript)) {
    Write-Host 'Installing frontend dependencies...'
    Push-Location -LiteralPath $frontend
    try { $code = Invoke-Native $npm.Source @('ci') } finally { Pop-Location }
    if ($code -ne 0) {
        Write-Failure 'npm ci failed. Check your Node.js version and network connection, then run this script again.'
        exit 1
    }
}

New-Item -ItemType Directory -Force -Path $runDir | Out-Null
$dbFile = if ($env:ANIX_DB_PATH) { $env:ANIX_DB_PATH } else { Join-Path $root 'data\anix-dev.sqlite3' }
$failure = $null
try {
    # The API inherits this process's environment. PYTHONUTF8 makes Python read
    # text files as UTF-8, as it does on macOS and Linux. The previous values are
    # restored so the settings do not leak into the PowerShell session.
    $saved = @{}
    foreach ($name in 'ANIX_AI_MODE', 'ANIX_DB_PATH', 'PYTHONUTF8') {
        $saved[$name] = [Environment]::GetEnvironmentVariable($name, 'Process')
    }
    try {
        $env:ANIX_AI_MODE = $aiMode
        $env:ANIX_DB_PATH = $dbFile
        $env:PYTHONUTF8 = '1'
        $apiProcess = Start-Background $root "`"$venvPython`" -m uvicorn python_backend.app:app --host 127.0.0.1 --port 8080 --reload --reload-dir python_backend" $apiLog $apiPid
    } finally {
        foreach ($name in $saved.Keys) {
            [Environment]::SetEnvironmentVariable($name, $saved[$name], 'Process')
        }
    }
    $webProcess = Start-Background $frontend "`"$($node.Source)`" `"$viteScript`" --host 127.0.0.1 --strictPort" $webLog $webPid

    $deadline = (Get-Date).AddSeconds(60)
    while ((Get-Date) -lt $deadline) {
        $apiStatus = Get-HttpStatus 'http://127.0.0.1:8080/api/agent-reviews/setup'
        if ($apiStatus -ge 500) { $failure = "The API answered HTTP $apiStatus."; break }
        if ($apiStatus -eq 200 -and (Get-HttpStatus 'http://127.0.0.1:5173/') -eq 200) {
            Write-Host "Anix is running at http://127.0.0.1:5173/ ($aiMode mode)."
            Write-Host 'Stop it with .\scripts\stop.ps1. Logs: .run\api.log and .run\web.log'
            exit 0
        }
        if ($apiProcess.HasExited) { $failure = 'The API process exited.'; break }
        if ($webProcess.HasExited) { $failure = 'The web app process exited.'; break }
        Start-Sleep -Milliseconds 250
    }
} catch {
    $failure = $_.Exception.Message
}

Write-Failure "Anix did not become ready. $failure Check .run\api.log and .run\web.log."
foreach ($log in $apiLog, $webLog) {
    if (Test-Path -LiteralPath $log) {
        Write-Failure "--- last lines of .run\$(Split-Path -Leaf $log):"
        Get-Content -LiteralPath $log -Tail 12 | ForEach-Object { Write-Failure $_ }
    }
}
if ((Test-Path -LiteralPath $apiLog) -and (Select-String -LiteralPath $apiLog -SimpleMatch 'get_logger()' -Quiet)) {
    Write-Failure 'This is the FastAPI and OpenTelemetry incompatibility described in python_backend\constraints.txt. Fix the environment with:'
    Write-Failure '  .venv\Scripts\python.exe -m pip install -r python_backend\requirements.txt -c python_backend\constraints.txt'
}
& (Join-Path $PSScriptRoot 'stop.ps1') *> $null
exit 1
