param(
  [switch]$StartEngines,
  [switch]$SkipEngineRecovery
)

$ErrorActionPreference = "Stop"
$siosRoot = Split-Path -Parent $PSScriptRoot
$runtimeLogDirectory = Join-Path $siosRoot ".runtime-logs"
$startupLog = Join-Path $runtimeLogDirectory "startup.log"
$nodeExecutable = (Get-Command node.exe -ErrorAction SilentlyContinue).Source
$dockerExecutable = (Get-Command docker.exe -ErrorAction SilentlyContinue).Source

New-Item -ItemType Directory -Path $runtimeLogDirectory -Force | Out-Null

function Write-StartupLog {
  param([string]$Message)
  Add-Content -LiteralPath $startupLog -Value "[$(Get-Date -Format o)] $Message"
}

function Import-SiosEnvironment {
  param([string]$Path)

  if (-not (Test-Path -LiteralPath $Path)) {
    throw "SIOS environment file was not found: $Path"
  }
  $loadedKeys = [System.Collections.Generic.HashSet[string]]::new(
    [System.StringComparer]::OrdinalIgnoreCase
  )
  foreach ($line in Get-Content -LiteralPath $Path) {
    $trimmed = $line.Trim()
    if (-not $trimmed -or $trimmed.StartsWith("#")) { continue }
    $separator = $trimmed.IndexOf("=")
    if ($separator -lt 1) { continue }
    $key = $trimmed.Substring(0, $separator).Trim()
    if ($key -notmatch '^[A-Z][A-Z0-9_]*$') { continue }
    $value = $trimmed.Substring($separator + 1).Trim()
    if (
      $value.Length -ge 2 -and
      (($value.StartsWith('"') -and $value.EndsWith('"')) -or
       ($value.StartsWith("'") -and $value.EndsWith("'")))
    ) {
      $value = $value.Substring(1, $value.Length - 2)
    }
    Set-Item -LiteralPath "Env:$key" -Value $value
    [void]$loadedKeys.Add($key)
  }

  # The startup script can be launched from a shell that still carries an old 30-second
  # scheduler value. When .env does not define these non-sensitive settings, make the
  # current application defaults authoritative instead of inheriting stale process state.
  $analysisDefaults = @{
    AI_REPORT_TIMEOUT_MS = "240000"
    AI_REQUEST_TIMEOUT_MS = "120000"
    AI_REQUEST_MAX_ATTEMPTS = "3"
    AI_ANALYSIS_STAGE_TIMEOUT_MS = "360000"
    AI_ANALYSIS_SMALL_RECORD_LIMIT = "30"
    AI_ANALYSIS_SMALL_TEXT_LIMIT = "24000"
    AI_ANALYSIS_LARGE_RECORD_LIMIT = "300"
    AI_ANALYSIS_LARGE_TEXT_LIMIT = "160000"
    AI_ANALYSIS_CHUNK_SIZE = "100"
    AI_ANALYSIS_MAX_CHUNKS = "20"
    AI_ANALYSIS_CHUNK_CONCURRENCY = "2"
    AI_ANALYSIS_MAX_COMMENTS = "200"
    AI_COMMENT_STANCE_MAX_COMMENTS = "40"
    AI_INVALID_OUTPUT_RETRIES = "1"
    AI_CIRCUIT_BREAKER_THRESHOLD = "3"
    AI_CIRCUIT_BREAKER_COOLDOWN_MS = "60000"
    AI_RETRY_DELAY_MS = "1000"
    AI_RETRY_JITTER_MS = "250"
    SCHEDULER_AI_ANALYSIS_ATTEMPTS = "1"
    SCHEDULER_AI_ANALYSIS_TIMEOUT_MS = "1020000"
    AI_ANALYSIS_TIMEOUT_STEP_MS = "120000"
    AI_ANALYSIS_MAX_TIMEOUT_MS = "1380000"
  }
  foreach ($entry in $analysisDefaults.GetEnumerator()) {
    if (-not $loadedKeys.Contains($entry.Key)) {
      Set-Item -LiteralPath "Env:$($entry.Key)" -Value $entry.Value
    }
  }
}

function Test-ListeningPort {
  param([int]$Port)
  return [bool](
    Get-NetTCPConnection -State Listen -LocalPort $Port -ErrorAction SilentlyContinue
  )
}

function Start-NodeService {
  param(
    [string]$Name,
    [int]$Port,
    [string[]]$Arguments
  )

  if (Test-ListeningPort -Port $Port) {
    Write-StartupLog "$Name already listening on $Port"
    return
  }

  $previousPort = $env:PORT
  $previousDatabaseUrl = $env:DATABASE_URL
  $env:PORT = "$Port"
  if ($Name -eq "api") {
    $databaseUrl = $env:DATABASE_URL
    if ([string]::IsNullOrWhiteSpace($databaseUrl)) {
      $databaseUrlLine = Get-Content (Join-Path $siosRoot ".env") |
        Where-Object { $_ -match '^DATABASE_URL=' } |
        Select-Object -First 1
      if ($databaseUrlLine) {
        $databaseUrl = $databaseUrlLine.Substring("DATABASE_URL=".Length)
      }
    }

    if (-not [string]::IsNullOrWhiteSpace($databaseUrl)) {
      $env:DATABASE_URL = $databaseUrl.Replace("host.docker.internal", "127.0.0.1")
    }
  }
  try {
    Start-Process `
      -FilePath $nodeExecutable `
      -ArgumentList $Arguments `
      -WorkingDirectory $siosRoot `
      -WindowStyle Hidden `
      -RedirectStandardOutput (Join-Path $runtimeLogDirectory "$Name.out.log") `
      -RedirectStandardError (Join-Path $runtimeLogDirectory "$Name.err.log")
    Write-StartupLog "Started $Name on $Port"
  } finally {
    $env:PORT = $previousPort
    $env:DATABASE_URL = $previousDatabaseUrl
  }
}

function Test-HttpEndpoint {
  param([string]$Url)
  try {
    $response = Invoke-WebRequest -Uri $Url -UseBasicParsing -TimeoutSec 8
    return $response.StatusCode -ge 200 -and $response.StatusCode -lt 500
  } catch {
    return $false
  }
}

function Start-SiosCloudflareTunnel {
  $cloudflaredService = Get-Service -Name "Cloudflared" -ErrorAction SilentlyContinue
  if ($cloudflaredService) {
    if ($cloudflaredService.Status -ne "Running") {
      Start-Service -Name $cloudflaredService.Name
      Write-StartupLog "Started Cloudflared service"
    }
    return
  }

  if (Get-Process -Name "cloudflared" -ErrorAction SilentlyContinue) {
    Write-StartupLog "Cloudflared process already running"
    return
  }

  $cloudflaredExecutable = Join-Path $siosRoot ".tools\cloudflared.exe"
  $cloudflaredConfig = Join-Path $siosRoot ".runtime\cloudflared\config.yml"
  $cloudflaredLogDirectory = Join-Path $siosRoot ".runtime\cloudflared"
  if (
    -not (Test-Path -LiteralPath $cloudflaredExecutable) -or
    -not (Test-Path -LiteralPath $cloudflaredConfig)
  ) {
    Write-StartupLog "Cloudflared manual configuration is not available"
    return
  }

  New-Item -ItemType Directory -Path $cloudflaredLogDirectory -Force | Out-Null
  $quotedConfig = '"' + $cloudflaredConfig + '"'
  Start-Process `
    -FilePath $cloudflaredExecutable `
    -ArgumentList @("tunnel", "--config", $quotedConfig, "run") `
    -WorkingDirectory $siosRoot `
    -WindowStyle Hidden `
    -RedirectStandardOutput (Join-Path $cloudflaredLogDirectory "stdout.log") `
    -RedirectStandardError (Join-Path $cloudflaredLogDirectory "stderr.log")
  Write-StartupLog "Started manual Cloudflared tunnel"
}

if (-not $dockerExecutable) {
  throw "docker.exe was not found"
}
if (-not $nodeExecutable -or -not (Test-Path -LiteralPath $nodeExecutable)) {
  throw "node.exe was not found on PATH"
}

Set-Location -LiteralPath $siosRoot
Import-SiosEnvironment -Path (Join-Path $siosRoot ".env")
Write-StartupLog "SIOS startup requested"

& $dockerExecutable info *> $null
if ($LASTEXITCODE -ne 0) {
  $siosDockerDesktopExecutable = Join-Path $env:ProgramFiles "Docker\Docker\Docker Desktop.exe"
  if (Test-Path -LiteralPath $siosDockerDesktopExecutable) {
    Start-Process -FilePath $siosDockerDesktopExecutable -WindowStyle Hidden
    Write-StartupLog "Docker Desktop startup requested"
  }
}

$dockerReady = $false
for ($attempt = 1; $attempt -le 180; $attempt += 1) {
  & $dockerExecutable info *> $null
  if ($LASTEXITCODE -eq 0) {
    $dockerReady = $true
    break
  }
  Start-Sleep -Seconds 5
}
if (-not $dockerReady) {
  throw "Docker did not become ready within 15 minutes"
}

& $dockerExecutable compose `
  --env-file (Join-Path $siosRoot ".env") `
  -f (Join-Path $siosRoot "infrastructure\docker-compose.yml") `
  up -d postgres
if ($LASTEXITCODE -ne 0) {
  throw "PostgreSQL Docker service failed to start"
}

& $dockerExecutable compose `
  --env-file (Join-Path $siosRoot ".env") `
  -f (Join-Path $siosRoot "compose.yml") `
  up -d redis rabbitmq
if ($LASTEXITCODE -ne 0) {
  throw "Redis or RabbitMQ Docker service failed to start"
}

if ($StartEngines -and -not $SkipEngineRecovery) {
  $engineGroups = @(
    @{
      Name = "instagram"
      ComposeFile = "infrastructure\docker-compose.instagram.local.yml"
      Services = @("instagram-postgres", "instagram-redis", "instagram-engine")
    },
    @{
      Name = "social"
      ComposeFile = "infrastructure\docker-compose.social.local.yml"
      Services = @(
        "tiktok-backend",
        "tiktok-adapter",
        "twitter-postgres",
        "twitter-redis",
        "twitter-engine",
        "news-engine"
      )
    }
  )

  foreach ($group in $engineGroups) {
    & $dockerExecutable compose `
      --env-file (Join-Path $siosRoot ".env") `
      -f (Join-Path $siosRoot $group.ComposeFile) `
      up -d --no-build @($group.Services)
    if ($LASTEXITCODE -ne 0) {
      Write-StartupLog "Engine group $($group.Name) failed to start; API runtime will retry it on demand"
    } else {
      Write-StartupLog "Engine group $($group.Name) dependencies and containers started"
    }
  }
}

Start-NodeService `
  -Name "orchestrator" `
  -Port 3320 `
  -Arguments @("services\engine-orchestrator\dist\main.js")

Start-NodeService `
  -Name "api" `
  -Port 3310 `
  -Arguments @("apps\api\dist\main.js")

& powershell.exe `
  -NoProfile `
  -NonInteractive `
  -WindowStyle Hidden `
  -ExecutionPolicy Bypass `
  -File (Join-Path $siosRoot "tools\repair-sios-web.ps1")
if ($LASTEXITCODE -ne 0) {
  throw "Web health repair failed"
}
Write-StartupLog "Web asset health verified on 3000"

Start-SiosCloudflareTunnel

Write-StartupLog "SIOS startup sequence completed"
