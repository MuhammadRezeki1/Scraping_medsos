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
if (-not (Test-Path -LiteralPath $nodeExecutable)) {
  throw "Node.js was not found at $nodeExecutable"
}

Set-Location -LiteralPath $siosRoot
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
  -f (Join-Path $siosRoot "infrastructure\docker-compose.local.yml") `
  up -d postgres redis rabbitmq
if ($LASTEXITCODE -ne 0) {
  throw "Core Docker services failed to start"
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
  -ExecutionPolicy Bypass `
  -File (Join-Path $siosRoot "tools\repair-sios-web.ps1")
if ($LASTEXITCODE -ne 0) {
  throw "Web health repair failed"
}
Write-StartupLog "Web asset health verified on 3000"

Start-SiosCloudflareTunnel

Write-StartupLog "SIOS startup sequence completed"
