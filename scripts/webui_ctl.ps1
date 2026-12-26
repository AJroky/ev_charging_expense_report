param(
    [Parameter(Mandatory = $true)]
    [ValidateSet("start", "stop")]
    [string]$Action,

    [int]$Port = 5000,

    [switch]$NoBrowser
)

$ErrorActionPreference = "Stop"

$RootDir = Split-Path -Parent $PSScriptRoot
Set-Location -LiteralPath $RootDir

$PidFile = Join-Path $RootDir ".webui.pid"
$OutLog = Join-Path $RootDir ".webui.log"
$ErrLog = Join-Path $RootDir ".webui.err.log"
$BaseUrl = "http://127.0.0.1:$Port"
$HealthUrl = "$BaseUrl/api/capabilities"

function Test-ServerReady {
    try {
        $resp = Invoke-WebRequest -Uri $HealthUrl -UseBasicParsing -TimeoutSec 2
        return ($resp.StatusCode -eq 200)
    } catch {
        return $false
    }
}

function Get-TrackedProcess {
    if (-not (Test-Path -LiteralPath $PidFile)) {
        return $null
    }
    $raw = (Get-Content -LiteralPath $PidFile -ErrorAction SilentlyContinue | Select-Object -First 1)
    if (-not $raw) {
        return $null
    }
    $parsedPid = 0
    if (-not [int]::TryParse($raw.Trim(), [ref]$parsedPid)) {
        return $null
    }
    $proc = Get-Process -Id $parsedPid -ErrorAction SilentlyContinue
    if ($proc -and ($proc.ProcessName -like "python*")) {
        return $proc
    }
    return $null
}

function Find-FallbackServerProcesses {
    $foundPids = @()
    $listeningPids = @()
    try {
        $conns = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue
        if ($conns) {
            $listeningPids = $conns | Select-Object -ExpandProperty OwningProcess -Unique
        }
    } catch {
        $listeningPids = @()
    }

    try {
        $pyProcs = Get-CimInstance Win32_Process -Filter "Name like 'python%.exe'" -ErrorAction SilentlyContinue
        foreach ($p in $pyProcs) {
            $cmd = [string]$p.CommandLine
            $isAppPy = ($cmd -match '(?i)\bapp\.py\b')
            $isListening = ($listeningPids -contains [int]$p.ProcessId)
            $isWorkspace = ($cmd -like "*$RootDir*")
            if ($isAppPy -and ($isListening -or $isWorkspace)) {
                $foundPids += [int]$p.ProcessId
            }
        }
    } catch {
        # Ignore WMI/CIM failures
    }
    return ($foundPids | Select-Object -Unique)
}

if ($Action -eq "start") {
    $existing = Get-TrackedProcess
    if ((Test-ServerReady) -or $existing) {
        if ($existing -and -not (Test-ServerReady)) {
            Start-Sleep -Milliseconds 500
        }
        Write-Host "EV Charging Expense Report WebUI is already running at $BaseUrl"
        if (-not $NoBrowser) {
            Start-Process $BaseUrl
        }
        exit 0
    }

    if (Test-Path -LiteralPath $PidFile) {
        Remove-Item -LiteralPath $PidFile -Force -ErrorAction SilentlyContinue
    }

    $pyCmd = Get-Command python -ErrorAction SilentlyContinue
    if (-not $pyCmd) {
        Write-Error "Python was not found in PATH. Please install Python 3 and try again."
        exit 1
    }

    $env:PORT = "$Port"
    $proc = Start-Process `
        -FilePath $pyCmd.Source `
        -ArgumentList "app.py" `
        -WorkingDirectory $RootDir `
        -WindowStyle Hidden `
        -RedirectStandardOutput $OutLog `
        -RedirectStandardError $ErrLog `
        -PassThru

    Set-Content -LiteralPath $PidFile -Value $proc.Id -Encoding ASCII

    $ready = $false
    for ($i = 0; $i -lt 40; $i++) {
        if (Test-ServerReady) {
            $ready = $true
            break
        }
        if ($proc.HasExited) {
            break
        }
        Start-Sleep -Milliseconds 250
    }

    if (-not $ready) {
        Remove-Item -LiteralPath $PidFile -Force -ErrorAction SilentlyContinue
        Write-Host "Failed to start EV Charging Expense Report WebUI." -ForegroundColor Red
        if (Test-Path -LiteralPath $ErrLog) {
            $errText = Get-Content -LiteralPath $ErrLog -Raw -ErrorAction SilentlyContinue
            if ($errText) { Write-Host $errText }
        }
        if (Test-Path -LiteralPath $OutLog) {
            $outText = Get-Content -LiteralPath $OutLog -Raw -ErrorAction SilentlyContinue
            if ($outText) { Write-Host $outText }
        }
        exit 1
    }

    # Verify PID matches listening process (handles Python launcher/shim if any)
    try {
        $conns = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue
        if ($conns) {
            $ownerPid = ($conns | Select-Object -First 1 -ExpandProperty OwningProcess)
            if ($ownerPid -and $ownerPid -ne $proc.Id) {
                $ownerProc = Get-Process -Id $ownerPid -ErrorAction SilentlyContinue
                if ($ownerProc -and ($ownerProc.ProcessName -like "python*")) {
                    Set-Content -LiteralPath $PidFile -Value $ownerPid -Encoding ASCII
                }
            }
        }
    } catch {
        # Keep original PID
    }

    Write-Host "EV Charging Expense Report WebUI started at $BaseUrl"
    if (-not $NoBrowser) {
        Start-Process $BaseUrl
    }
    exit 0
}

if ($Action -eq "stop") {
    $stopped = $false

    $tracked = Get-TrackedProcess
    if ($tracked) {
        Stop-Process -Id $tracked.Id -Force -ErrorAction SilentlyContinue
        $stopped = $true
    }

    $fallbackPids = Find-FallbackServerProcesses
    foreach ($fpid in $fallbackPids) {
        if (-not $tracked -or $fpid -ne $tracked.Id) {
            Stop-Process -Id $fpid -Force -ErrorAction SilentlyContinue
            $stopped = $true
        }
    }

    if (Test-Path -LiteralPath $PidFile) {
        Remove-Item -LiteralPath $PidFile -Force -ErrorAction SilentlyContinue
    }

    if ($stopped) {
        Write-Host "EV Charging Expense Report WebUI stopped."
    } else {
        Write-Host "EV Charging Expense Report WebUI is not running."
    }
    exit 0
}
