# Built by Hari - MIT License
# Local secrets/PII scan (same checks as .github/workflows/scan.yml).
#   scripts/scan.ps1 [-WordsFile path\to\private-words.txt]
# Words: -WordsFile, or the HARI_FORBIDDEN_WORDS env var (comma separated). Keep the list out of the repo.
param([string]$WordsFile = '')
$ErrorActionPreference = 'Stop'
Set-Location (Split-Path $PSScriptRoot -Parent)
$fail = $false
$gl = Get-Command gitleaks -ErrorAction SilentlyContinue
if ($gl) { & gitleaks detect --source . --redact --no-banner --verbose; if ($LASTEXITCODE) { $fail = $true } }
else { Write-Warning 'gitleaks not installed, secrets scan skipped (winget install gitleaks.gitleaks)' }
$words = @()
if ($WordsFile) { $words += Get-Content $WordsFile }
if ($env:HARI_FORBIDDEN_WORDS) { $words += $env:HARI_FORBIDDEN_WORDS -split ',' }
$words = $words | ForEach-Object { $_.Trim() } | Where-Object { $_ }
if ($words) {
  $tmp = New-TemporaryFile; Set-Content $tmp $words
  $hits = git grep -n -I -i -F -f $tmp -- . 2>$null
  Remove-Item $tmp
  if ($hits) { 'Forbidden words found at (words not echoed):'; $hits | ForEach-Object { ($_ -split ':')[0..1] -join ':' }; $fail = $true }
} else { 'No forbidden words configured, word check skipped.' }
if ($fail) { exit 1 } else { 'scan OK' }
