# Built by Hari - MIT License
<#
.SYNOPSIS
  PC side of the LIVE cross-device test (checkpoint item 16): HariAI services as a "connected device" (satellite)
  with a THROW-AWAY data folder, talking to the Mac mini hub over Tailscale.

.DESCRIPTION
  Default is the DRY RUN: loopback only (127.0.0.1), a simulated Mac runs inside the test, nothing leaves this PC.
  -Mode live is the real thing: the sync listener binds to this PC's Tailscale IP ONLY (never 0.0.0.0, never a LAN
  address; a guard inside pc-live.js refuses any other bind). Live mode asks for a typed yes first.
  No Ollama, no push, no real data: the data folder is empty at the start and is yours to delete afterwards (it asks).

.EXAMPLE
  .\pc-side.ps1                                   # dry run on loopback
  .\pc-side.ps1 -Mode live                        # asks for the Mac's Tailscale IP
  .\pc-side.ps1 -Mode live -HubIp 100.101.102.103 -RealPcManager
#>
[CmdletBinding()]
param(
  [ValidateSet('dry', 'live')][string]$Mode = 'dry',
  [string]$HubIp,
  [int]$HubPort = 47821,
  [string]$DataDir,
  [string]$HariAIWin = 'G:\Developer\Projects\_wt\hariai-train1\win',
  [switch]$RealPcManager,
  [string]$Steps = '',
  [switch]$KeepData
)
$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$runner = Join-Path $here 'pc-live.js'

function Write-Step([string]$text) { Write-Host "`n>> $text" -ForegroundColor Cyan }

# ---- checks ----
$node = Get-Command node -ErrorAction SilentlyContinue
if (-not $node) { throw 'Node.js is not on PATH.' }
if (-not (Test-Path (Join-Path $HariAIWin 'services\sync\index.js'))) { throw "HariAI services not found under $HariAIWin (use -HariAIWin)." }
if (-not $DataDir) { $DataDir = Join-Path 'G:\Developer\Projects\_wt\_livetest-data' ("{0}-{1}" -f $Mode, (Get-Date -Format 'yyyyMMdd-HHmmss')) }
$DataDir = [System.IO.Path]::GetFullPath($DataDir)
if ($DataDir -notlike 'G:\Developer\*') { throw "DataDir must be under G:\Developer (got $DataDir)." }
if (Test-Path $DataDir) { if (Get-ChildItem $DataDir -Force -ErrorAction SilentlyContinue) { throw "DataDir $DataDir is not empty. The test needs a fresh, throw-away folder." } }
New-Item -ItemType Directory -Force -Path $DataDir | Out-Null

# ---- Tailscale: show this PC's address ----
Write-Step 'Tailscale on this PC'
$tsExe = (Get-Command tailscale -ErrorAction SilentlyContinue).Source
if (-not $tsExe -and (Test-Path 'C:\Program Files\Tailscale\tailscale.exe')) { $tsExe = 'C:\Program Files\Tailscale\tailscale.exe' }
$myIp = $null
if ($tsExe) { try { $myIp = (& $tsExe ip -4 2>$null | Select-Object -First 1) } catch { $myIp = $null } }
if ($myIp) { Write-Host "  This PC's Tailscale IP: $myIp" -ForegroundColor Green } else { Write-Host '  Tailscale: no address (not installed, or switched off).' -ForegroundColor Yellow }
if ($Mode -eq 'live' -and -not $myIp) { throw 'Live mode needs Tailscale running on this PC. Start it and run again.' }

# ---- environment for the test (throw-away) ----
$env:HARIAI_USER_DATA = Join-Path $DataDir 'electron-userdata'   # what the Electron app would use; nothing real is read
$env:HARI_LIVE_DIR = $DataDir
$env:HARI_LIVE_SRC = $HariAIWin
if (-not $RealPcManager) { $env:HARI_APPS_DIR = Join-Path $DataDir 'apps' }   # fake PC Manager registers here; the real discovery folder is untouched
Remove-Item Env:HARIAI_OLLAMA_HOST -ErrorAction SilentlyContinue                # no Ollama anywhere in this test
Write-Step "Mode: $Mode"
Write-Host "  data folder (throw-away): $DataDir"
Write-Host "  HariAI services (read only): $HariAIWin"
Write-Host ("  PC Manager: " + $(if ($RealPcManager) { 'REAL (Game Mode and stats come from the installed PC Manager)' } else { 'fake, loopback only' }))

if ($Mode -eq 'live') {
  Write-Host ''
  Write-Host "  LIVE MODE opens ONE listener: $myIp port 47821 (your Tailscale address only, not 0.0.0.0, not the LAN)." -ForegroundColor Yellow
  Write-Host '  Other devices on your tailnet can reach it; they still cannot do anything without the pairing digits.' -ForegroundColor Yellow
  $yes = Read-Host '  Type  LIVE  to continue'
  if ($yes -cne 'LIVE') { Write-Host 'Cancelled, nothing started.'; return }
}

# ---- run, and always stop everything on exit ----
$nodeArgs = @($runner, '--mode', $Mode, '--dir', $DataDir, '--src', $HariAIWin, '--hub-port', "$HubPort")
if ($HubIp) { $nodeArgs += @('--hub-host', $HubIp) }
if ($RealPcManager) { $nodeArgs += '--real-pcm' }
if ($Steps) { $nodeArgs += @('--steps', $Steps) }
$exit = 1
try {
  Write-Step 'Starting the test (Ctrl+C stops everything)'
  & $node.Source @nodeArgs
  $exit = $LASTEXITCODE
}
finally {
  # belt and braces: nothing started by this run may still be listening
  if ($Mode -eq 'live') {
    $left = Get-NetTCPConnection -State Listen -LocalPort $HubPort -ErrorAction SilentlyContinue | Where-Object { $_.LocalAddress -eq $myIp }
    if ($left) { Write-Host "  WARNING: something still listens on ${myIp}:$HubPort (pid $($left.OwningProcess -join ','))" -ForegroundColor Red }
    else { Write-Host "  Confirmed: nothing listens on ${myIp}:$HubPort any more." -ForegroundColor Green }
  }
  Remove-Item Env:HARI_APPS_DIR -ErrorAction SilentlyContinue
  Remove-Item Env:HARI_LIVE_DIR, Env:HARI_LIVE_SRC, Env:HARIAI_USER_DATA -ErrorAction SilentlyContinue
}

Write-Step "Finished (exit code $exit). 0 = everything passed or was confirmed."
Write-Host "  transcript: $(Join-Path $DataDir 'live-transcript.txt')"
Write-Host "  results:    $(Join-Path $DataDir 'live-results.json')"
if (-not $KeepData -and $Mode -eq 'live') {
  $a = Read-Host "  Delete the throw-away folder $DataDir ? Type DELETE to remove it (Enter keeps it; transcript and results are inside)"
  if ($a -ceq 'DELETE') { Remove-Item -LiteralPath $DataDir -Recurse -Force; Write-Host '  Removed.' }
}
exit $exit
