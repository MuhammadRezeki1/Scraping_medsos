param(
  [int]$Port = 3000,
  [switch]$ForceRestart
)

$ErrorActionPreference = "Stop"
$siosRoot = Split-Path -Parent $PSScriptRoot
$webDirectory = Join-Path $siosRoot "apps\web"
$nextExecutable = Join-Path $webDirectory "node_modules\next\dist\bin\next"
$buildIdFile = Join-Path $webDirectory ".next\BUILD_ID"
$runtimeLogDirectory = Join-Path $siosRoot ".runtime-logs"
$nodeExecutable = (Get-Command node.exe -ErrorAction Stop).Source

function Get-WebListener {
  return Get-NetTCPConnection -State Listen -LocalPort $Port -ErrorAction SilentlyContinue |
    Select-Object -First 1
}

function Get-BrokenAssets {
  # A running Next.js process keeps its route manifests in memory. A build that
  # replaces `.next` underneath that process can therefore break only selected
  # routes while another route still looks healthy. Check every critical shell
  # entry point, including Dataset Center, so a partial manifest mismatch is
  # detected and repaired automatically.
  $criticalRoutes = @(
    "/engines",
    "/engine-sessions",
    "/dataset-center",
    "/schedulers",
    "/analysis-workflow"
  )
  $assets = @()
  foreach ($route in $criticalRoutes) {
    $page = Invoke-WebRequest `
      -Uri "http://127.0.0.1:$Port$route" `
      -UseBasicParsing `
      -TimeoutSec 10
    if (-not $page.Content.Contains("O.M.E.G.A")) {
      return @("$route tidak dikenali sebagai halaman O.M.E.G.A")
    }
    $assets += [regex]::Matches(
      $page.Content,
      '(?:href|src)="([^"]+\.(?:css|js)[^"]*)"'
    ) | ForEach-Object {
      $_.Groups[1].Value
    } | Where-Object {
      $_ -like "/_next/static/*"
    }
  }
  $assets = @($assets | Select-Object -Unique)

  if (-not $assets) {
    return @("Halaman tidak merujuk asset Next.js")
  }

  $failures = @()
  foreach ($asset in $assets) {
    try {
      $response = Invoke-WebRequest `
        -Uri "http://127.0.0.1:$Port$asset" `
        -UseBasicParsing `
        -TimeoutSec 10
      if ($response.StatusCode -ne 200) {
        $failures += "$asset -> HTTP $($response.StatusCode)"
      }
    } catch {
      $statusCode = $_.Exception.Response.StatusCode.value__
      $failures += "$asset -> HTTP $statusCode"
    }
  }
  return $failures
}

function Stop-SiosWeb {
  $listener = Get-WebListener
  if (-not $listener) {
    return
  }

  $processId = $listener.OwningProcess
  $process = Get-CimInstance Win32_Process -Filter "ProcessId = $processId"
  $normalizedCommandLine = if ($process) {
    ($process.CommandLine -replace '/', '\').ToLowerInvariant()
  } else {
    ""
  }
  $normalizedWebDirectory = $webDirectory.ToLowerInvariant()
  $normalizedArguments = (($normalizedCommandLine -replace '"', ' ') -replace '\s+', ' ')
  $usesRelativeSiosNextExecutable = $normalizedArguments.Contains(
    " node_modules\next\dist\bin\next start "
  )
  $isSiosNextProcess = (
    (
      $normalizedCommandLine.Contains($normalizedWebDirectory) -or
      $usesRelativeSiosNextExecutable
    ) -and
    $normalizedCommandLine.Contains("next\dist\bin\next") -and
    $normalizedArguments.Contains(" start ") -and
    $normalizedArguments.Contains(" -p $Port")
  )
  if (
    -not $process -or
    $process.Name -ne "node.exe" -or
    -not $isSiosNextProcess
  ) {
    throw "Port $Port dipakai proses lain; penghentian dibatalkan demi keamanan."
  }

  Stop-Process -Id $processId
  for ($attempt = 1; $attempt -le 20; $attempt += 1) {
    if (-not (Get-WebListener)) {
      return
    }
    Start-Sleep -Milliseconds 250
  }
  throw "Proses web lama tidak berhenti dalam 5 detik."
}

function Start-SiosWeb {
  if (-not (Test-Path -LiteralPath $buildIdFile)) {
    throw "Build web belum tersedia. Jalankan 'pnpm --filter web build' terlebih dahulu."
  }

  New-Item -ItemType Directory -Path $runtimeLogDirectory -Force | Out-Null
  $timestamp = Get-Date -Format "yyyyMMdd-HHmmss"
  # Start-Process joins ArgumentList values into one command line on Windows.
  # Preserve the executable script path because the repository path contains spaces.
  $quotedNextExecutable = '"' + $nextExecutable + '"'
  Start-Process `
    -FilePath $nodeExecutable `
    -ArgumentList @(
      $quotedNextExecutable,
      "start",
      "-H",
      "127.0.0.1",
      "-p",
      "$Port"
    ) `
    -WorkingDirectory $webDirectory `
    -WindowStyle Hidden `
    -RedirectStandardOutput (Join-Path $runtimeLogDirectory "web-$timestamp.out.log") `
    -RedirectStandardError (Join-Path $runtimeLogDirectory "web-$timestamp.err.log")

  for ($attempt = 1; $attempt -le 60; $attempt += 1) {
    if (Get-WebListener) {
      try {
        $failures = @(Get-BrokenAssets)
        if ($failures.Count -eq 0) {
          return
        }
      } catch {
        # Next.js may need another moment before all routes and assets are ready.
      }
    }
    Start-Sleep -Milliseconds 500
  }
  throw "Web tidak sehat dalam 30 detik setelah restart."
}

$listener = Get-WebListener
if ($listener -and -not $ForceRestart) {
  try {
    $brokenAssets = @(Get-BrokenAssets)
    if ($brokenAssets.Count -eq 0) {
      Write-Output "SIOS web sehat; seluruh asset rute kritis tersedia."
      exit 0
    }
    Write-Output "Build web tidak sinkron: $($brokenAssets -join ', ')"
  } catch {
    Write-Output "Web merespons tidak normal: $($_.Exception.Message)"
  }
}

Stop-SiosWeb
Start-SiosWeb
$buildId = Get-Content -LiteralPath $buildIdFile -Raw
Write-Output "SIOS web berhasil diperbaiki pada build $($buildId.Trim())."
