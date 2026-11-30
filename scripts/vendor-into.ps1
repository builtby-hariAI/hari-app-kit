# Built by Hari - MIT License
# Copy chosen kit packages into an app folder (vendor/hari-app-kit) and record which kit commit they came from.
#   scripts/vendor-into.ps1 -Target C:\Developer\Projects\my-app -Packages ui,updater,local-api-base [-Spec] [-Force] [-WhatIf]
# Run it from a checkout of the kit at the tag you want (git checkout v0.3.0). Re-run to update; the script
# replaces only the folders it manages and writes vendor/hari-app-kit/KIT-VERSION.json.
# Refuses a dirty kit checkout (the recorded commit would not match the files) unless -Force.
[CmdletBinding(SupportsShouldProcess)]
param(
  [Parameter(Mandatory)][string]$Target,
  [Parameter(Mandatory)][string[]]$Packages,
  [switch]$Spec,    # also copy spec/ (formats and fixtures)
  [switch]$Force
)
$ErrorActionPreference = 'Stop'
$kit = Split-Path $PSScriptRoot -Parent
$names = @($Packages | ForEach-Object { $_ -split ',' } | ForEach-Object { $_.Trim() } | Where-Object { $_ })
if (-not (Test-Path -LiteralPath $Target -PathType Container)) { throw "Target folder not found: $Target" }
$Target = (Resolve-Path -LiteralPath $Target).Path
if ($Target.TrimEnd('\', '/') -eq $kit.TrimEnd('\', '/')) { throw 'Target is the kit itself.' }

foreach ($n in $names) {
  if ($n -notmatch '^[a-z0-9][a-z0-9-]*$') { throw "Bad package name: $n" }
  if (-not (Test-Path (Join-Path $kit "packages/$n") -PathType Container)) {
    $have = (Get-ChildItem (Join-Path $kit 'packages') -Directory).Name -join ', '
    throw "No such package: $n. Available: $have"
  }
}

$commit = (git -C $kit rev-parse HEAD).Trim()
$dirty = (git -C $kit status --porcelain)
if ($dirty -and -not $Force) { throw 'The kit checkout has uncommitted changes. Commit or stash them, or pass -Force (the record will say dirty).' }
$tag = (git -C $kit describe --tags --exact-match 2>$null)
if ($LASTEXITCODE) { $tag = $null }
$branch = (git -C $kit rev-parse --abbrev-ref HEAD).Trim()

$dest = Join-Path $Target 'vendor/hari-app-kit'
$items = @(); foreach ($n in $names) { $items += [pscustomobject]@{ Name = "packages/$n"; Src = (Join-Path $kit "packages/$n") } }
if ($Spec) { $items += [pscustomobject]@{ Name = 'spec'; Src = (Join-Path $kit 'spec') } }
$items += [pscustomobject]@{ Name = 'LICENSE'; Src = (Join-Path $kit 'LICENSE') }

# Only tracked files are copied (no node_modules, dist or local junk).
foreach ($it in $items) {
  $out = Join-Path $dest $it.Name
  if ($PSCmdlet.ShouldProcess($out, "copy from $($it.Src)")) {
    if (Test-Path -LiteralPath $out) { Remove-Item -LiteralPath $out -Recurse -Force }
    $rel = $it.Name
    $tracked = @(git -C $kit ls-files -- $rel)
    foreach ($f in $tracked) {
      $to = Join-Path $dest $f
      New-Item -ItemType Directory -Force -Path (Split-Path $to -Parent) | Out-Null
      Copy-Item -LiteralPath (Join-Path $kit $f) -Destination $to -Force
    }
    "  copied $($it.Name) ($($tracked.Count) files)"
  }
}

$record = [ordered]@{
  kit      = 'hari-app-kit'
  commit   = $commit
  tag      = $tag
  branch   = $branch
  dirty    = [bool]$dirty
  packages = $names
  spec     = [bool]$Spec
  vendored = (Get-Date).ToString('yyyy-MM-dd')
}
if ($PSCmdlet.ShouldProcess((Join-Path $dest 'KIT-VERSION.json'), 'write version record')) {
  New-Item -ItemType Directory -Force -Path $dest | Out-Null
  ($record | ConvertTo-Json) + "`n" | Set-Content -LiteralPath (Join-Path $dest 'KIT-VERSION.json') -Encoding utf8
  "Recorded kit commit $($commit.Substring(0,10)) $(if ($tag) { "($tag)" }) in vendor/hari-app-kit/KIT-VERSION.json"
}
