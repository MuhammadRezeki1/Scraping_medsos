param(
  [switch]$Uninstall
)

$ErrorActionPreference = "Stop"
$siosRoot = Split-Path -Parent $PSScriptRoot
$taskName = "SIOS Adaptive Mission Engine"

if ($Uninstall) {
  Unregister-ScheduledTask -TaskName $taskName -Confirm:$false -ErrorAction SilentlyContinue
  Write-Host "Scheduled Task '$taskName' dihapus."
  exit 0
}

$startupScript = Join-Path $siosRoot "tools\start-sios-stack.ps1"
if (-not (Test-Path -LiteralPath $startupScript)) {
  throw "Startup script tidak ditemukan: $startupScript"
}

$hiddenLauncher = Join-Path $siosRoot "tools\start-sios-stack-hidden.vbs"
if (-not (Test-Path -LiteralPath $hiddenLauncher)) {
  throw "Hidden startup launcher tidak ditemukan: $hiddenLauncher"
}

$quotedLauncher = '"' + $hiddenLauncher + '"'
$action = New-ScheduledTaskAction `
  -Execute (Join-Path $env:WINDIR "System32\wscript.exe") `
  -Argument $quotedLauncher `
  -WorkingDirectory $siosRoot
$logonTrigger = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
$watchdogTrigger = New-ScheduledTaskTrigger `
  -Once `
  -At (Get-Date).AddMinutes(1) `
  -RepetitionInterval (New-TimeSpan -Minutes 2) `
  -RepetitionDuration (New-TimeSpan -Days 3650)
$settings = New-ScheduledTaskSettingsSet `
  -AllowStartIfOnBatteries `
  -DontStopIfGoingOnBatteries `
  -StartWhenAvailable `
  -MultipleInstances IgnoreNew `
  -RestartCount 3 `
  -RestartInterval (New-TimeSpan -Minutes 1) `
  -ExecutionTimeLimit (New-TimeSpan -Hours 0)
$principal = New-ScheduledTaskPrincipal `
  -UserId $env:USERNAME `
  -LogonType Interactive `
  -RunLevel Limited

Register-ScheduledTask `
  -TaskName $taskName `
  -Description "Watchdog OMEGA: memulihkan Docker, database, API, web, Cloudflare, dan antrean worker setiap dua menit." `
  -Action $action `
  -Trigger @($logonTrigger, $watchdogTrigger) `
  -Settings $settings `
  -Principal $principal `
  -Force | Out-Null

Write-Host "Scheduled Task '$taskName' aktif untuk $env:USERNAME."
