// Built by Hari - MIT License
'use strict';
// Licence gate (nothing runs on GitHub, so release.ps1 / release-mac.sh call this): walks the PRODUCTION
// dependency tree of an app (dependencies + non-missing optionalDependencies, resolved like Node does through
// node_modules) and fails on GPL, AGPL, LGPL, non-commercial, UNLICENSED, or a missing/unknown licence.
//   node scripts/licence-check.js <app-dir> [--allow scripts/licence-allow.json] [--npm-ls]
// --npm-ls takes the package list from `npm ls --omit=dev --all --json` (needs npm on PATH) instead of walking node_modules.
// The allowlist maps "name" or "name@version" to a reason, for exceptions someone has reviewed, e.g.
//   { "sharp-libvips@1.0.0": "LGPL, optional, installed separately by the user's npm, reviewed 2026-11-30" }
// Not legal advice: it reads package metadata only. "OR" accepts if any alternative is fine, "AND" needs all.
const fs = require('node:fs');
const path = require('node:path');

const OK = new Set(['MIT', 'MIT-0', 'ISC', 'BSD-2-CLAUSE', 'BSD-3-CLAUSE', '0BSD', 'APACHE-2.0', 'BLUEOAK-1.0.0', 'PYTHON-2.0',
  'UNLICENSE', 'CC0-1.0', 'ZLIB', 'WTFPL', 'CC-BY-4.0', 'CC-BY-3.0', 'OFL-1.1', 'MPL-2.0', 'BSD', 'ARTISTIC-2.0']);
const BAD = [/^A?GPL/i, /^LGPL/i, /^GPL/i, /(^|-)NC(-|$)/i, /^UNLICENSED$/i, /^SEE LICENSE/i, /^NONE$/i, /^PROPRIETARY/i, /SSPL/i, /BUSL/i, /COMMONS-CLAUSE/i];

function classify(id) {
  const s = String(id).trim().replace(/\+$/, '');
  if (!s) return 'unknown';
  if (BAD.some((r) => r.test(s))) return 'bad';
  return OK.has(s.toUpperCase()) ? 'ok' : 'unknown';
}

// Evaluate an SPDX expression: parentheses, AND, OR (AND binds tighter). Returns {ok, why}.
function evalExpr(expr) {
  const tokens = String(expr).replace(/\(/g, ' ( ').replace(/\)/g, ' ) ').split(/\s+/).filter(Boolean);
  let i = 0;
  const parseOr = () => { let v = parseAnd(); while (tokens[i] && /^or$/i.test(tokens[i])) { i++; const r = parseAnd(); v = { ok: v.ok || r.ok, why: v.ok ? v.why : r.ok ? r.why : v.why + ' / ' + r.why }; } return v; };
  const parseAnd = () => { let v = parseAtom(); while (tokens[i] && /^and$/i.test(tokens[i])) { i++; const r = parseAtom(); v = { ok: v.ok && r.ok, why: !v.ok ? v.why : r.why }; } return v; };
  const parseAtom = () => {
    const t = tokens[i++];
    if (t === '(') { const v = parseOr(); if (tokens[i] === ')') i++; return v; }
    if (t === undefined) return { ok: false, why: 'empty licence' };
    const c = classify(t);
    return { ok: c === 'ok', why: c === 'ok' ? t : `${t} (${c === 'bad' ? 'not allowed' : 'unknown licence'})` };
  };
  return parseOr();
}

function licenceOf(pkg) {
  if (typeof pkg.license === 'string') return pkg.license;
  if (pkg.license && typeof pkg.license.type === 'string') return pkg.license.type;
  if (Array.isArray(pkg.licenses) && pkg.licenses.length) return '(' + pkg.licenses.map((l) => (typeof l === 'string' ? l : l.type)).join(' OR ') + ')';
  return '';
}

function resolvePkg(name, fromDir, rootDir) {
  for (let d = fromDir; ; d = path.dirname(d)) {
    const p = path.join(d, 'node_modules', name, 'package.json');
    if (fs.existsSync(p)) return p;
    if (path.dirname(d) === d || d === path.dirname(rootDir)) return null;
  }
}

function check(appDir, { allow = {}, includeRoot = false } = {}) {
  const root = path.resolve(appDir);
  const rootPkgFile = path.join(root, 'package.json');
  if (!fs.existsSync(rootPkgFile)) throw new Error('no package.json in ' + root);
  if (!fs.existsSync(path.join(root, 'node_modules'))) throw new Error('no node_modules in ' + root + ': run npm ci --omit=dev there first');
  const rootPkg = JSON.parse(fs.readFileSync(rootPkgFile, 'utf8'));
  const seen = new Set(); const problems = []; const allowed = []; let count = 0;
  const visit = (pkgFile, pkg, optional) => {
    const key = pkg.name + '@' + pkg.version;
    if (seen.has(key)) return; seen.add(key); count++;
    const lic = licenceOf(pkg);
    const r = lic ? evalExpr(lic) : { ok: false, why: 'no licence field' };
    if (!r.ok) {
      const why = allow[key] || allow[pkg.name];
      if (why) allowed.push({ pkg: key, licence: lic, reason: why }); else problems.push({ pkg: key, licence: lic || '(none)', why: r.why, optional });
    }
    const dir = path.dirname(pkgFile);
    for (const [name, isOpt] of [...Object.keys(pkg.dependencies || {}).map((n) => [n, false]), ...Object.keys(pkg.optionalDependencies || {}).map((n) => [n, true])]) {
      const f = resolvePkg(name, dir, root);
      if (!f) { if (!isOpt) problems.push({ pkg: name, licence: '(not installed)', why: 'production dependency of ' + key + ' is not installed', optional: false }); continue; }
      visit(f, JSON.parse(fs.readFileSync(f, 'utf8')), isOpt);
    }
  };
  if (includeRoot) visit(rootPkgFile, rootPkg, false);
  else {
    for (const [name, isOpt] of [...Object.keys(rootPkg.dependencies || {}).map((n) => [n, false]), ...Object.keys(rootPkg.optionalDependencies || {}).map((n) => [n, true])]) {
      const f = resolvePkg(name, root, root);
      if (!f) { if (!isOpt) problems.push({ pkg: name, licence: '(not installed)', why: 'production dependency is not installed', optional: false }); continue; }
      visit(f, JSON.parse(fs.readFileSync(f, 'utf8')), isOpt);
    }
  }
  return { ok: problems.length === 0, checked: count, problems, allowed };
}

// Same verdicts, but the package list comes from `npm ls --omit=dev --all --json` (what npm itself says will be
// installed in production), then each package's licence is read from its package.json on disk.
function checkNpmLs(appDir, { allow = {}, lsJson } = {}) {
  const root = path.resolve(appDir);
  if (!lsJson) {
    const { spawnSync } = require('node:child_process');
    const r = spawnSync('npm', ['ls', '--omit=dev', '--all', '--json'], { cwd: root, encoding: 'utf8', shell: process.platform === 'win32', maxBuffer: 256 * 1024 * 1024 });
    try { lsJson = JSON.parse(r.stdout); } catch { throw new Error('npm ls gave no JSON: ' + String(r.stderr).slice(0, 200)); }
  }
  const seen = new Set(); const problems = []; const allowed = []; let count = 0;
  const walk = (deps, fromDir) => {
    for (const [name, node] of Object.entries(deps || {})) {
      const f = resolvePkg(name, fromDir, root);
      if (!f) { if (!node.extraneous) problems.push({ pkg: name, licence: '(not installed)', why: 'npm ls lists it but it is not in node_modules', optional: false }); continue; }
      const pkg = JSON.parse(fs.readFileSync(f, 'utf8'));
      const key = pkg.name + '@' + pkg.version;
      if (!seen.has(key)) {
        seen.add(key); count++;
        const lic = licenceOf(pkg);
        const r = lic ? evalExpr(lic) : { ok: false, why: 'no licence field' };
        if (!r.ok) {
          const why = allow[key] || allow[pkg.name];
          if (why) allowed.push({ pkg: key, licence: lic, reason: why }); else problems.push({ pkg: key, licence: lic || '(none)', why: r.why, optional: false });
        }
      }
      walk(node.dependencies, path.dirname(fs.realpathSync(f)));
    }
  };
  walk(lsJson.dependencies, root);
  return { ok: problems.length === 0, checked: count, problems, allowed };
}

module.exports = { check, checkNpmLs, evalExpr, classify };

if (require.main === module) {
  const args = process.argv.slice(2);
  const npmLs = args.includes('--npm-ls'); if (npmLs) args.splice(args.indexOf('--npm-ls'), 1);
  const ai = args.indexOf('--allow');
  const allowFile = ai >= 0 ? args.splice(ai, 2)[1] : path.join(__dirname, 'licence-allow.json');
  const dir = args[0] || '.';
  try {
    let allow = {};
    if (fs.existsSync(allowFile)) allow = JSON.parse(fs.readFileSync(allowFile, 'utf8'));
    const r = npmLs ? checkNpmLs(dir, { allow }) : check(dir, { allow });
    for (const a of r.allowed) console.log(`allowed (reviewed): ${a.pkg} ${a.licence}: ${a.reason}`);
    for (const p of r.problems) console.log(`LICENCE PROBLEM: ${p.pkg}  ${p.licence}  ${p.why}${p.optional ? '  [optional dependency]' : ''}`);
    console.log(r.ok ? `licence check OK (${r.checked} packages)` : `licence check FAILED (${r.problems.length} problem(s), ${r.checked} packages)`);
    process.exit(r.ok ? 0 : 1);
  } catch (e) { console.error('licence check could not run: ' + e.message); process.exit(2); }
}
