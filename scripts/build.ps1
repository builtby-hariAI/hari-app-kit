# Built by Hari - MIT License
# Local build, mirrors .github/workflows/release.yml for the current OS.
#   scripts/build.ps1 -AppDir template [-Kind beta|stable|dev] [-Version 1.2.3] [-Dir]
# beta   -> <package.json version>-beta.<N>, N = git commit count; yml files renamed to beta*.yml
# stable -> -Version required; latest*.yml plus beta*.yml copies
# -Dir   -> unpacked folder only (fast)
# Nothing is uploaded. Publish by hand with `gh release create` if/when Hari says so.
param([string]$AppDir = '.', [ValidateSet('beta','stable','dev')][string]$Kind = 'dev', [string]$Version = '', [switch]$Dir)
$ErrorActionPreference = 'Stop'
$env:CSC_IDENTITY_AUTO_DISCOVERY = 'false'
Push-Location $AppDir
try {
  $base = (node -p "require('./package.json').version.split('-')[0]").Trim()
  $n = (git rev-list --count HEAD).Trim()
  if (-not $Version) {
    $Version = switch ($Kind) { 'beta' { "$base-beta.$n" } 'dev' { "$base-dev.$n" } default { throw 'stable needs -Version' } }
  }
  npm ci
  if ($LASTEXITCODE) { throw 'npm ci failed' }
  $args = @('electron-builder', '--publish', 'never', "-c.extraMetadata.version=$Version")
  if ($IsMacOS) { $args += @('--mac', '--universal') } else { $args += @('--win', '--x64') }
  if ($Dir) { $args += '--dir' }
  Remove-Item dist -Recurse -Force -ErrorAction SilentlyContinue
  npx @args
  if ($LASTEXITCODE) { throw 'electron-builder failed' }
  Get-ChildItem dist -Filter 'latest*.yml' | ForEach-Object {
    $b = Join-Path dist ($_.Name -replace '^latest', 'beta')
    if ($Kind -eq 'beta') { Move-Item $_.FullName $b -Force } else { Copy-Item $_.FullName $b -Force }
  }
  "Built $Version in $((Resolve-Path dist).Path)"
} finally { Pop-Location }
