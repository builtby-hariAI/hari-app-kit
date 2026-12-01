# Built by Hari - MIT License
# Local secrets / PII scan. Three layers:
#   1. gitleaks, if on PATH (git history AND the working tree)
#   2. name list: one word or phrase per line, case-insensitive. Default file scripts/scan-names.txt
#      (gitignored, never commit it), or -NamesFile, or HARI_FORBIDDEN_WORDS env (comma separated).
#      A MISSING list is a FAILURE (exit 3) because the forbidden-words layer would silently be off.
#      Only -AllowMissingNames downgrades it to a loud warning; release.ps1 never passes it.
#   3. built-in regex scan for common secret shapes (keys, tokens, *_TOKEN= / *_SECRET= / *_KEY= assignments).
# Matches are reported as file:line only; matched text is never echoed. A line containing "scan:allow" is skipped.
#   scripts/scan.ps1 [-NamesFile path] [-AllowMissingNames] [-Root dir]
# Exit codes: 0 clean, 1 findings, 3 name list missing (and not allowed).
param([string]$NamesFile = '', [switch]$AllowMissingNames, [string]$Root = '')
$ErrorActionPreference = 'Stop'
if (-not $Root) { $Root = Split-Path $PSScriptRoot -Parent }
Set-Location -LiteralPath $Root
$fail = $false
$missingNames = $false

if (Get-Command gitleaks -ErrorAction SilentlyContinue) {
  if (Test-Path -LiteralPath (Join-Path $Root '.git')) {
    & gitleaks git --redact --no-banner 2>$null            # history (gitleaks >= 8.19)
    if ($LASTEXITCODE -eq 126 -or $LASTEXITCODE -eq 127) { & gitleaks detect --source . --redact --no-banner }
    if ($LASTEXITCODE) { $fail = $true }
  }
  & gitleaks dir . --redact --no-banner 2>$null            # uncommitted work too
  if ($LASTEXITCODE -gt 1) { Write-Warning 'gitleaks dir unsupported by this version; working tree covered by layer 3 only' }
  elseif ($LASTEXITCODE) { $fail = $true }
} else { Write-Warning 'gitleaks not on PATH, layer 1 skipped (winget install gitleaks.gitleaks)' }

if (-not $NamesFile -and $env:HARI_SCAN_NAMES_FILE) { $NamesFile = $env:HARI_SCAN_NAMES_FILE }
if (-not $NamesFile) { $NamesFile = Join-Path $PSScriptRoot 'scan-names.txt' }
$names = @()
if (Test-Path -LiteralPath $NamesFile) { $names += Get-Content -LiteralPath $NamesFile }
if ($env:HARI_FORBIDDEN_WORDS) { $names += $env:HARI_FORBIDDEN_WORDS -split ',' }
$names = @($names | ForEach-Object { $_.Trim() } | Where-Object { $_ -and -not $_.StartsWith('#') })
if (-not $names) {
  $missingNames = $true
  Write-Warning "NAME LIST MISSING OR EMPTY ($NamesFile): the forbidden-words layer is OFF. Pass -NamesFile <path> or set HARI_FORBIDDEN_WORDS."
}

# tracked + untracked-but-not-ignored files (git), or every file under -Root when it is not a git work tree
$inGit = $false
try { $inGit = ((& git rev-parse --is-inside-work-tree 2>$null) -eq 'true') } catch { $inGit = $false }
$files = if ($inGit) { @(git ls-files -co --exclude-standard | Where-Object { Test-Path -LiteralPath $_ -PathType Leaf }) }
         else { @(Get-ChildItem -LiteralPath . -Recurse -File -Force | ForEach-Object { $_.FullName.Substring((Get-Location).Path.Length + 1).Replace('\', '/') }) }
$sec = '[A-Za-z0-9_.-]*(token|secret|_key|api-?key|password|passwd)[A-Za-z0-9_]*'
$rx = [ordered]@{
  'private key block'    = '-----BEGIN [A-Z ]*PRIVATE KEY( BLOCK)?-----|PuTTY-User-Key-File'
  'AWS access key'       = '\b(AKIA|ASIA|AGPA|AIDA|AROA)[0-9A-Z]{16}\b'
  'AWS secret assignment'= '(?i)aws_?secret_?access_?key\s*[:=]'
  'GitHub token'         = '\bgh[pousr]_[A-Za-z0-9]{36,}\b|\bgithub_pat_[A-Za-z0-9_]{50,}\b'
  'Anthropic/OpenAI key' = '\bsk-(ant-)?[A-Za-z0-9_-]{32,}'
  'Stripe key'           = '\b[sr]k_(live|test)_[0-9A-Za-z]{16,}|\bwhsec_[0-9A-Za-z]{24,}'
  'Slack token/webhook'  = '\bxox[abprsoe]-[A-Za-z0-9-]{10,}|hooks\.slack\.com/services/T[A-Za-z0-9]+/B[A-Za-z0-9]+/[A-Za-z0-9]+'
  'Google API key'       = '\bAIza[0-9A-Za-z_-]{35}\b'
  # Quoted literal: client_secret: "value", my_api_key = 'value', GITHUB_TOKEN="value" (any case, code or config).
  # Placeholders ($VAR, <...>, {{...}}), file paths and calls are not flagged.
  'secret assignment (quoted)' = ('(?i)\b' + $sec + '\b\s*[:=]\s*[''"](?!\$|%|<|\{|[A-Za-z]:[\x5C/]|/|\.|[A-Za-z0-9_-]+\()[^''"\s]{8,}[''"]')
  # Bare .env, shell or yaml style at the start of a line: GITHUB_TOKEN=value, export AWS_SECRET_KEY=value, MY_API_KEY: value.
  'secret assignment (env)'    = ('(?-i)^\s*(export\s+|set\s+|\$env:|-\s+)?[A-Z0-9_]*(TOKEN|SECRET|_KEY|APIKEY|PASSWORD|PASSWD)[A-Z0-9_]*\s*[:=]\s*(?!\$|%|<|\{|[A-Za-z]:[\x5C/]|/|\.)[^\s''"();,]{8,}\s*$')
}
$self = @('scripts/scan.ps1', 'scripts/scan.sh')
$hits = New-Object System.Collections.Generic.List[string]
$unreadable = New-Object System.Collections.Generic.List[string]
$scanned = 0
foreach ($f in $files) {
  if ($f -in $self -or $f -match '(package-lock\.json|\.(png|ico|icns|zip|exe|dmg|blockmap|woff2|sig))$') { continue }
  foreach ($n in $names) { if ($f.IndexOf($n, [StringComparison]::OrdinalIgnoreCase) -ge 0) { $hits.Add("${f} [name list, in path]") } }
  try { $lines = @(Get-Content -LiteralPath $f -ErrorAction Stop) } catch { $unreadable.Add($f); continue }
  $scanned++
  for ($i = 0; $i -lt $lines.Count; $i++) {
    $l = [string]$lines[$i]
    if ($l.Contains('scan:allow')) { continue }
    foreach ($k in $rx.Keys) { if ($l -match $rx[$k]) { $hits.Add("${f}:$($i + 1) [$k]") } }
    foreach ($n in $names) { if ($l.IndexOf($n, [StringComparison]::OrdinalIgnoreCase) -ge 0) { $hits.Add("${f}:$($i + 1) [name list]") } }
  }
}
# layer 4: the Node privacy gate (emails, home paths, Tailscale addresses, optional private names; see docs/PRIVACY-AND-LICENCES.md)
& node (Join-Path $PSScriptRoot 'privacy-gate.js') --root $Root
if ($LASTEXITCODE) { $fail = $true }
# layer 5: the licence gate (GPL/AGPL/LGPL/NC/UNLICENSED/unknown in `npm ls --omit=dev --all`); needs npm ci first
if (Test-Path -LiteralPath (Join-Path $Root 'node_modules')) { & node (Join-Path $PSScriptRoot 'licence-check.js') $Root --npm-ls; if ($LASTEXITCODE) { $fail = $true } }
else { Write-Warning 'node_modules missing, licence gate skipped (run npm ci)' }
if ($unreadable.Count) { Write-Warning "$($unreadable.Count) file(s) could not be read and were NOT scanned:"; $unreadable | ForEach-Object { "  $_" } }
if ($hits.Count) { 'Findings (text not echoed):'; $hits | ForEach-Object { "  $_" }; $fail = $true }
if ($fail) { 'scan FAILED'; exit 1 }
if ($missingNames -and -not $AllowMissingNames) { 'scan FAILED: name list missing (use -NamesFile, or -AllowMissingNames to accept a partial scan)'; exit 3 }
if ($missingNames) { "scan PARTIAL ($scanned files scanned, NAME LIST WAS NOT CHECKED)"; exit 0 }
"scan OK ($scanned files scanned)"
