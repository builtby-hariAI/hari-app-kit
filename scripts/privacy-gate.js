// Built by Hari - MIT License
'use strict';
// Personal-data gate. Scans tracked files (and, with --staged, the staged diff) for things that must never be
// published: emails, API keys/tokens, home-folder paths, Tailscale addresses (100.64.0.0/10), *.ts.net names,
// and an optional PRIVATE names list. Prints file:line and the rule; never prints the matched text.
//   node scripts/privacy-gate.js [--root dir] [--staged] [--names path] [--allow path]
// Names list: one word or phrase per line, case-insensitive. Path comes from --names, env HARI_PRIVATE_NAMES_FILE,
// or the gitignored file scripts/private-names.txt. It is never committed; the kit ships nobody's names.
// Allow-list (default scripts/privacy-allow.txt): one entry per line, either a piece of the matched text
// (for deliberate fake test values) or a file pattern like "docs/**" to skip a file.
// A line containing "privacy:allow" is skipped. Exit: 0 clean, 1 findings, 2 could not run.
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const RULES = [
  ['email address', /\b[A-Za-z0-9._%+-]+@(?!\d+x\.)[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}\b/g],
  ['private key block', /-----BEGIN [A-Z ]*PRIVATE KEY( BLOCK)?-----/g],
  ['Anthropic/OpenAI key', /\bsk-(ant-)?[A-Za-z0-9_-]{20,}/g],
  ['GitHub token', /\bgh[pousr]_[A-Za-z0-9]{20,}\b|\bgithub_pat_[A-Za-z0-9_]{20,}\b/g],
  ['AWS access key', /\b(AKIA|ASIA)[0-9A-Z]{16}\b/g],
  ['home path (Windows)', /\b[A-Za-z]:[\\/]+Users[\\/]+(?!Public\b|Default\b|All Users\b|<|\{|%|\$|\*|name\b|you\b|user(name)?\b|me\b|example\b)[^\\/\s'"`<>|:*?]+/gi],
  ['home path (Mac/Linux)', /(?:^|[^A-Za-z0-9_.])\/(?:Users|home)\/(?!shared\b|<|\{|\$|\*|name\b|you\b|user(name)?\b|me\b|example\b|runner\b)[A-Za-z0-9._-]+\//g],
  ['*.ts.net name', /\b[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.ts\.net\b/g],
];
const TS_IP = /(?<![\d.])100\.(\d{1,3})\.\d{1,3}\.\d{1,3}(?![\d.]|\/\d)/g; // 100.64.0.0/10 = 100.64 - 100.127
const SKIP_FILE = /(^|\/)package-lock\.json$|\.(png|jpe?g|gif|ico|icns|zip|exe|dmg|blockmap|woff2?|sig|pdf|wav|mp3|mp4|onnx|bin)$/i;
const SELF = new Set(['scripts/privacy-gate.js', 'scripts/privacy-allow.txt', 'scripts/test/privacy-gate.test.js']);

function globToRe(g) {
  const esc = g.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*\*/g, '\u0000').replace(/\*/g, '[^/]*').replace(/\u0000/g, '.*');
  return new RegExp('^' + esc + '$');
}

function loadAllow(file) {
  const subs = []; const files = [];
  if (file && fs.existsSync(file)) {
    for (const raw of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
      const l = raw.trim(); if (!l || l.startsWith('#')) continue;
      if (/[/*]/.test(l) && !l.includes('@') && !/^\d/.test(l)) files.push(globToRe(l)); else subs.push(l.toLowerCase());
    }
  }
  return { subs, files };
}

function loadNames(root, explicit) {
  const cands = [explicit, process.env.HARI_PRIVATE_NAMES_FILE, path.join(root, 'scripts', 'private-names.txt')].filter(Boolean);
  for (const c of cands) if (fs.existsSync(c)) {
    return fs.readFileSync(c, 'utf8').split(/\r?\n/).map((s) => s.trim()).filter((s) => s && !s.startsWith('#')).map((s) => s.toLowerCase());
  }
  return [];
}

// Scan one text; returns [{line, rule}].
function scanText(text, { names = [], allow = { subs: [], files: [] } } = {}) {
  const out = [];
  text.split(/\r?\n/).forEach((line, i) => {
    if (line.includes('privacy:allow')) return;
    const okMatch = (m) => allow.subs.some((s) => m.toLowerCase().includes(s));
    for (const [rule, rx] of RULES) {
      rx.lastIndex = 0; let m;
      while ((m = rx.exec(line))) { if (!okMatch(m[0])) { out.push({ line: i + 1, rule }); break; } }
    }
    TS_IP.lastIndex = 0; let m;
    while ((m = TS_IP.exec(line))) { const b = +m[1]; if (b >= 64 && b <= 127 && !okMatch(m[0])) { out.push({ line: i + 1, rule: 'Tailscale address (100.64.0.0/10)' }); break; } }
    const low = line.toLowerCase();
    if (names.some((n) => low.includes(n))) out.push({ line: i + 1, rule: 'private names list' });
  });
  return out;
}

function git(root, args) { return spawnSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 }); }

function listFiles(root) {
  const r = git(root, ['ls-files', '-co', '--exclude-standard', '-z']);
  if (r.status === 0) return r.stdout.split('\0').filter(Boolean);
  const out = []; // not a git tree: walk
  const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { if (['node_modules', '.git'].includes(e.name)) continue; const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else out.push(path.relative(root, p).replace(/\\/g, '/')); } };
  walk(root); return out;
}

function run(root, { staged = false, namesFile, allowFile } = {}) {
  root = path.resolve(root);
  const names = loadNames(root, namesFile);
  const allow = loadAllow(allowFile || path.join(root, 'scripts', 'privacy-allow.txt'));
  const findings = []; let scanned = 0;
  const skip = (f) => SKIP_FILE.test(f) || SELF.has(f) || allow.files.some((re) => re.test(f));
  const nameInPath = (f) => names.length && names.some((n) => f.toLowerCase().includes(n));
  if (staged) {
    const d = git(root, ['diff', '--cached', '--unified=0', '--no-color', '--diff-filter=ACMR']);
    if (d.status !== 0) throw new Error('git diff --cached failed');
    let file = null; let ln = 0;
    for (const l of d.stdout.split(/\r?\n/)) {
      if (l.startsWith('+++ ')) { file = l.slice(4).replace(/^b\//, ''); if (file === '/dev/null') file = null; continue; }
      const h = /^@@ -\S+ \+(\d+)/.exec(l); if (h) { ln = +h[1]; continue; }
      if (!file || skip(file)) continue;
      if (l.startsWith('+')) { scanned++; const shown = nameInPath(file) ? '<path hidden>' : file; for (const f of scanText(l.slice(1), { names, allow })) findings.push({ file: shown, line: ln, rule: f.rule }); ln++; }
    }
  } else {
    for (const f of listFiles(root)) {
      if (skip(f)) continue;
      let text; try { text = fs.readFileSync(path.join(root, f), 'utf8'); } catch { continue; }
      if (text.includes('\0')) continue;
      scanned++;
      // a path that itself contains a private name is shown as a hidden label, never spelled out
      const shown = nameInPath(f) ? '<path hidden #' + scanned + '>' : f;
      if (shown !== f) findings.push({ file: shown, line: 0, rule: 'private names list (in file name)' });
      for (const x of scanText(text, { names, allow })) findings.push({ file: shown, line: x.line, rule: x.rule });
    }
  }
  return { ok: findings.length === 0, findings, scanned, namesLoaded: names.length };
}

module.exports = { run, scanText };

if (require.main === module) {
  const a = process.argv.slice(2); const get = (k) => { const i = a.indexOf(k); return i >= 0 ? a[i + 1] : undefined; };
  try {
    const r = run(get('--root') || path.resolve(__dirname, '..'), { staged: a.includes('--staged'), namesFile: get('--names'), allowFile: get('--allow') });
    if (!r.namesLoaded) console.log('note: no private names list found (HARI_PRIVATE_NAMES_FILE or scripts/private-names.txt); name check is off');
    for (const f of r.findings) console.log(`${f.file}:${f.line}  [${f.rule}]`);
    console.log(r.ok ? 'privacy gate OK' : `privacy gate FAILED (${r.findings.length} finding(s); matched text is not shown)`);
    process.exit(r.ok ? 0 : 1);
  } catch (e) { console.error('privacy gate could not run: ' + e.message); process.exit(2); }
}
