#!/bin/sh
# Built by Hari - MIT License
# Mac twin of scan.ps1: gitleaks (if present), a name list, built-in regexes.
# Reports file:line only, never the matched text. A line containing "scan:allow" is skipped.
#   scripts/scan.sh [names-file]        (default scripts/scan-names.txt, or $HARI_SCAN_NAMES_FILE)
# A MISSING name list is a failure (exit 3); ALLOW_MISSING_NAMES=1 downgrades it to a loud partial pass.
cd "$(dirname "$0")/.." || exit 1
fail=0
if command -v gitleaks >/dev/null 2>&1; then
  gitleaks git --redact --no-banner 2>/dev/null || gitleaks detect --source . --redact --no-banner || fail=1
  gitleaks dir . --redact --no-banner 2>/dev/null; [ $? -gt 1 ] && echo "gitleaks dir unsupported by this version"
else
  echo "WARNING: gitleaks not installed, layer 1 skipped (brew install gitleaks)"
fi
names="${1:-${HARI_SCAN_NAMES_FILE:-scripts/scan-names.txt}}"
tmp=$(mktemp -d) || exit 1
trap 'rm -rf "$tmp"' EXIT
git ls-files -co --exclude-standard -z | grep -z -v -E 'scripts/scan\.(sh|ps1)$|package-lock\.json$|\.(png|ico|icns|zip|exe|dmg|blockmap|woff2|sig)$' > "$tmp/files"
missing=0
if [ -f "$names" ]; then
  # drop blank lines and # comments (same as scan.ps1)
  grep -v -E '^[[:space:]]*(#|$)' "$names" > "$tmp/names"
fi
if [ -s "$tmp/names" ]; then
  out=$(xargs -0 grep -n -H -I -i -F -f "$tmp/names" < "$tmp/files" | grep -v 'scan:allow' | cut -d: -f1,2 | sed 's/$/ [name list]/')
  if [ -n "$out" ]; then echo "$out"; fail=1; fi
else
  missing=1
  echo "WARNING: NAME LIST MISSING OR EMPTY ($names): the forbidden-words layer is OFF."
fi
sec='[A-Za-z0-9_.-]*(token|secret|_key|api-?key|password|passwd)[A-Za-z0-9_]*'
rx='-----BEGIN [A-Z ]*PRIVATE KEY( BLOCK)?-----|PuTTY-User-Key-File|\b(AKIA|ASIA|AGPA|AIDA|AROA)[0-9A-Z]{16}\b|gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{50,}|sk-(ant-)?[A-Za-z0-9_-]{32,}|\b[sr]k_(live|test)_[0-9A-Za-z]{16,}|whsec_[0-9A-Za-z]{24,}|xox[abprsoe]-[A-Za-z0-9-]{10,}|hooks\.slack\.com/services/T[A-Za-z0-9]+/B[A-Za-z0-9]+/[A-Za-z0-9]+|AIza[0-9A-Za-z_-]{35}|aws_?secret_?access_?key[[:space:]]*[:=]'
out=$(xargs -0 grep -n -H -I -i -E -e "$rx" < "$tmp/files" | grep -v 'scan:allow' | cut -d: -f1,2 | sed 's/$/ [secret pattern]/')
if [ -n "$out" ]; then echo "$out"; fail=1; fi
# NAME=value assignments (quoted literal, or bare at the start of a line)
q="\b${sec}\b[[:space:]]*[:=][[:space:]]*['\"][^'\"[:space:]\$<{/.][^'\"[:space:]]{7,}['\"]"
out=$(xargs -0 grep -n -H -I -i -E -e "$q" < "$tmp/files" | grep -v -E "scan:allow|['\"][A-Za-z]:[\\/]" | cut -d: -f1,2 | sed 's/$/ [secret assignment]/')
if [ -n "$out" ]; then echo "$out"; fail=1; fi
b='^[[:space:]]*(export[[:space:]]+|set[[:space:]]+|-[[:space:]]+)?[A-Z0-9_]*(TOKEN|SECRET|_KEY|APIKEY|PASSWORD|PASSWD)[A-Z0-9_]*[[:space:]]*[:=][[:space:]]*[^[:space:]$%<{/.][^[:space:]'"'"'"();,]{7,}[[:space:]]*$'
out=$(xargs -0 grep -n -H -I -E -e "$b" < "$tmp/files" | grep -v 'scan:allow' | cut -d: -f1,2 | sed 's/$/ [secret assignment]/')
if [ -n "$out" ]; then echo "$out"; fail=1; fi
# layers 4 and 5: Node privacy gate and licence gate (docs/PRIVACY-AND-LICENCES.md)
node scripts/privacy-gate.js || fail=1
if [ -d node_modules ]; then node scripts/licence-check.js . --npm-ls || fail=1; else echo "WARNING: node_modules missing, licence gate skipped (run npm ci)"; fi
if [ $fail -ne 0 ]; then echo "scan FAILED"; exit 1; fi
if [ $missing -eq 1 ]; then
  [ "${ALLOW_MISSING_NAMES:-0}" = 1 ] && { echo "scan PARTIAL (name list was NOT checked)"; exit 0; }
  echo "scan FAILED: name list missing (set ALLOW_MISSING_NAMES=1 to accept a partial scan)"; exit 3
fi
echo "scan OK"
