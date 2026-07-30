param(
  [switch]$StartEngines,
  [switch]$SkipEngineRecovery
)

$ErrorActionPreference = "Stop"
$siosRoot = Split-Path -Parent $PSScriptRoot
$runtimeLogDirectory = Join-Path $siosRoot ".runtime-logs"
$startupLog = Join-Path $runtimeLogDirectory "startup.log"
$nodeExecutable = "C:\Program Files\nodejs\node.exe"
$dockerExecutable = (Get-Command docker.exe -ErrorAction SilentlyContinue).Source

New-Item -ItemType Directory -Path $runtimeLogDirectory -Force | Out-Null

function Write-StartupLog {
  param([string]$Message)
  Add-Content -LiteralPath $startupLog -Value "[$(Get-Date -Format o)] $Message"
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
  $env:PORT = "$Port"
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

if (-not $dockerExecutable) {
  throw "docker.exe was not found"
}
if (-not (Test-Path -LiteralPath $nodeExecutable)) {
  throw "Node.js was not found at $nodeExecutable"
}

Set-Location -LiteralPath $siosRoot
Write-StartupLog "SIOS startup requested"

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
  -f (Join-Path $siosRoot "infrastructure\docker-compose.local.yml") `
  up -d postgres redis rabbitmq
if ($LASTEXITCODE -ne 0) {
  throw "Core Docker services failed to start"
}

if ($StartEngines -and -not $SkipEngineRecovery) {
  $engines = @(
    @{ Name = "sios-instagram-engine"; Health = "http://127.0.0.1:8100/api/v1/health" },
    @{ Name = "sios-tiktok-backend"; Health = $null },
    @{ Name = "sios-tiktok-adapter"; Health = "http://127.0.0.1:8601/health" },
    @{ Name = "sios-twitter-engine"; Health = "http://127.0.0.1:8001/health" },
    @{ Name = "sios-news-engine"; Health = "http://127.0.0.1:8700/health" }
  )

  foreach ($engine in $engines) {
    & $dockerExecutable inspect $engine.Name *> $null
    if ($LASTEXITCODE -ne 0) {
      Write-StartupLog "Container $($engine.Name) is not installed"
      continue
    }

    $running = & $dockerExecutable inspect -f "{{.State.Running}}" $engine.Name
    if ($running -ne "true") {
      & $dockerExecutable start $engine.Name *> $null
      Write-StartupLog "Started container $($engine.Name)"
      continue
    }

    if ($engine.Health -and -not (Test-HttpEndpoint -Url $engine.Health)) {
      & $dockerExecutable restart $engine.Name *> $null
      Write-StartupLog "Restarted unhealthy container $($engine.Name)"
    }
  }
}

$cloudflared = Get-Service -Name "Cloudflared" -ErrorAction SilentlyContinue
if ($cloudflared -and $cloudflared.Status -ne "Running") {
  Start-Service -Name $cloudflared.Name
  Write-StartupLog "Started Cloudflared service"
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
  -ExecutionPolicy Bypass `
  -File (Join-Path $siosRoot "tools\repair-sios-web.ps1")
if ($LASTEXITCODE -ne 0) {
  throw "Web health repair failed"
}
Write-StartupLog "Web asset health verified on 3300"

Write-StartupLog "SIOS startup sequence completed"
