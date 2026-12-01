// Built by Hari - MIT License
'use strict';
// scan.ps1 fixtures are BUILT AT RUN TIME in a temp dir (never committed), so the repo itself stays clean
// for the scanner. Skipped when pwsh is not installed.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const SCAN = path.resolve(__dirname, '..', 'scan.ps1');
const hasPwsh = spawnSync('pwsh', ['-NoProfile', '-Command', 'exit 0']).status === 0;
const J = (...p) => p.join('');

function run(files, { names = ['zzforbiddenzz'], args = [] } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'scan-'));
  try {
    for (const [n, c] of Object.entries(files)) fs.writeFileSync(path.join(dir, n), c);
    const args2 = ['-NoProfile', '-File', SCAN, '-Root', dir, ...args];
    if (names) { const nf = path.join(dir, '..', path.basename(dir) + '-names.txt'); fs.writeFileSync(nf, names.join('\n')); args2.push('-NamesFile', nf); }
    else args2.push('-NamesFile', path.join(dir, 'does-not-exist.txt'));
    const r = spawnSync('pwsh', args2, { encoding: 'utf8', env: { ...process.env, HARI_FORBIDDEN_WORDS: '' } });
    return { code: r.status, out: r.stdout + r.stderr };
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

const secrets = {
  'github-token-env': J('GITHUB_TOK', 'EN=', 'abcdefgh12345678\n'),
  'any-token-env': J('export MY_SERVICE_TOK', 'EN=', 'abcdefgh12345678\n'),
  'secret-env': J('APP_SEC', 'RET=', 'abcdefgh12345678\n'),
  'key-env': J('PAYMENTS_API_', 'KEY=', 'abcdefgh12345678\n'),
  'quoted-yaml': J('client_sec', 'ret: "', 'abcdefgh12345678"\n'),
  'aws': J('id = AK', 'IA', 'ABCDEFGHIJKLMNOP\n'),
  'stripe': J('s = sk_', 'live_', 'abcdefghijklmnop1234\n'),
  'slack': J('t = xo', 'xb-', '1234567890-abcdefghij\n'),
  'slack-hook': J('u = https://hooks.sl', 'ack.com/services/T01234/B01234/abcdef123456\n'),
  'private-key': J('-----BEGIN RSA PRIV', 'ATE KEY-----\nabc\n'),
  'private-key2': J('-----BEGIN PRIV', 'ATE KEY-----\nabc\n'),
};

test('scan: every secret fixture is caught on its own', { skip: !hasPwsh }, () => {
  for (const [name, content] of Object.entries(secrets)) {
    const r = run({ [name + '.txt']: content });
    assert.equal(r.code, 1, `${name} should fail the scan: ${r.out}`);
    assert.match(r.out, new RegExp(name.replace(/[-.]/g, '[-.]')), name);
  }
});

test('scan: clean files and placeholders pass; matched text is never echoed', { skip: !hasPwsh }, () => {
  const clean = { 'a.js': "const token = process.env.TOKEN;\nconst x = { token: fs.readFileSync(p) };\nGITHUB_TOKEN=$GITHUB_TOKEN\n", 'b.md': 'Set HARI_UPDATE_KEY_FILE to a path.\n' };
  const r = run(clean);
  assert.equal(r.code, 0, r.out);
  const bad = run({ 'x.env': J('GITHUB_TOK', 'EN=', 'abcdefgh12345678\n') });
  assert.ok(!bad.out.includes('abcdefgh12345678'));
});

test('scan: a missing name list fails (exit 3); -AllowMissingNames is a loud partial pass; name hits fail', { skip: !hasPwsh }, () => {
  const files = { 'ok.txt': 'nothing here\n' };
  const miss = run(files, { names: null });
  assert.equal(miss.code, 3, miss.out);
  assert.match(miss.out, /NAME LIST MISSING/);
  const allowed = run(files, { names: null, args: ['-AllowMissingNames'] });
  assert.equal(allowed.code, 0);
  assert.match(allowed.out, /PARTIAL/);
  const hit = run({ 'n.txt': 'contains ZZForbiddenZZ text\n' });
  assert.equal(hit.code, 1);
  assert.match(hit.out, /name list/);
});
