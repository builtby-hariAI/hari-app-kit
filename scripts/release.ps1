# Built by Hari - MIT License
# Release pipeline: test -> scan -> build -> RAM gate -> SHA-256 list -> draft-release plan.
# DRY-RUN BY DEFAULT: nothing is created or uploaded. Only an explicit -Publish runs `gh`.
#   scripts/release.ps1 -AppDir template -Kind beta|stable [-Version 1.2.3] [-Repo owner/name] [-SkipRam] [-Publish]
# Manifests: build.ps1 renames electron-builder's latest*.yml to beta*.yml for beta builds
# (electron-updater on the beta channel reads beta.yml); stable uploads latest*.yml and beta*.yml.
param([string]$AppDir = 'template', [ValidateSet('beta', 'stable')][string]$Kind = 'beta', [string]$Version = '',
  [string]$Repo = '', [int]$MaxMB = 200, [int]$RamSeconds = 60, [switch]$SkipRam, [switch]$Publish)
$ErrorActionPreference = 'Stop'
$S = $PSScriptRoot
Set-Location (Split-Path $S -Parent)

# Fail fast, before minutes of build work. Publishing needs the signing key and a clean tree; a dry run does not.
if ($Publish) {
  if (-not $env:HARI_UPDATE_KEY_FILE) { throw 'Set HARI_UPDATE_KEY_FILE to the private update key (outside the repo). Unsigned updates are refused by the apps.' }
  if (git status --porcelain) { throw 'Working tree is not clean: commit or stash first, the tag must match what was built.' }
}

"`n##### test"
& "$S/test.ps1"; if ($LASTEXITCODE) { throw 'test failed' }
"`n##### scan"
& "$S/scan.ps1"; if ($LASTEXITCODE) { throw 'scan failed (a missing name list also fails: set HARI_SCAN_NAMES_FILE or HARI_FORBIDDEN_WORDS)' }
"`n##### licence gate (production dependencies of $AppDir)"
& node "$S/licence-check.js" $AppDir; if ($LASTEXITCODE) { throw 'licence check failed (GPL/AGPL/LGPL/NC/unknown in the production tree; see scripts/licence-allow.json for reviewed exceptions)' }
"`n##### build"
& "$S/build.ps1" -AppDir $AppDir -Kind $Kind -Version $Version; if ($LASTEXITCODE) { throw 'build failed' }
if (-not $SkipRam) {
  "`n##### ram-check"
  & "$S/ram-check.ps1" -AppDir $AppDir -Seconds $RamSeconds -MaxMB $MaxMB; if ($LASTEXITCODE) { throw 'ram-check failed' }
}

$dist = Join-Path $AppDir 'dist'

##### Sign update manifests (Ed25519). Key path from env, key stays outside the repo. See docs/UPDATE-SIGNING.md
if ($env:HARI_UPDATE_KEY_FILE) {
  # The signature is bound to the app: hariAppId = owner/repo (the apps and the USB launcher refuse any other id).
  if (-not $env:HARI_UPDATE_APP_ID) { if ($Repo) { $env:HARI_UPDATE_APP_ID = $Repo } else { throw 'Pass -Repo owner/name (or set HARI_UPDATE_APP_ID): signed manifests are bound to the app id.' } }
  & node (Join-Path $S 'sign-update.js') $dist; if ($LASTEXITCODE) { throw 'sign-update failed' }
} else { Write-Warning 'HARI_UPDATE_KEY_FILE not set: dry run continues WITHOUT signed manifests (-Publish refuses to start without it).' }
$files = @(Get-ChildItem $dist -File | Where-Object { $_.Name -match '\.(exe|zip|blockmap|dmg)$' -or $_.Name -match '^(latest|beta)(-mac|-linux)?\.yml(\.sig)?$' })
$ver = (Get-Content (Join-Path $AppDir 'package.json') -Raw | ConvertFrom-Json).version
$m = Get-ChildItem $dist -Filter '*.yml' | Where-Object { $_.Name -match '^(latest|beta)\.yml$' } | Select-Object -First 1
if ($m) { $v = (Select-String -Path $m.FullName -Pattern '^version:\s*(.+)$').Matches[0].Groups[1].Value.Trim(); if ($v) { $ver = $v } }
$tag = "v$ver"

"`n##### SHA-256"
$sums = @($files | ForEach-Object { "$((Get-FileHash $_.FullName -Algorithm SHA256).Hash.ToLower())  $($_.Name)" })
$sums
$sumFile = Join-Path $dist 'SHA256SUMS.txt'
Set-Content $sumFile $sums
$repoArg = if ($Repo) { " --repo $Repo" } else { '' }
$pre = if ($Kind -eq 'beta') { ' --prerelease' } else { '' }
$paths = @($files | ForEach-Object { $_.FullName }) + (Resolve-Path $sumFile).Path
$up = ($paths | ForEach-Object { "`"$_`"" }) -join ' '
$target = (git rev-parse HEAD)
$create = "gh release create $tag --draft$pre$repoArg --target $target --title `"$tag`" --generate-notes $up"
"`n##### Plan (Windows side)"
$create
"Then the Mac session: gh release upload $tag <mac files> --clobber$repoArg ; update updates/appcast.xml (Sparkle)"
"Whoever finishes second: gh release edit $tag --draft=false$repoArg"
if ($Publish) {
  "`n##### -Publish given: creating the DRAFT release"
  Invoke-Expression $create
  if ($LASTEXITCODE) { throw 'gh release create failed' }
} else { "`nDRY RUN: nothing uploaded. Re-run with -Publish only when Hari says so." }
