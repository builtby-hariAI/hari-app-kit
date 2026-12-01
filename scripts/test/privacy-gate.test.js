// Built by Hari - MIT License
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { run, scanText } = require('../privacy-gate');
const cli = path.join(__dirname, '..', 'privacy-gate.js');

// Leak strings are built from pieces so this file never trips the gate itself.
const leaks = {
  'email address': 'contact ' + 'someone' + '@' + 'gmail.com',
  'private key block': '-----BEGIN ' + 'RSA PRIVATE KEY-----',
  'Anthropic/OpenAI key': 'k = ' + 'sk-ant-' + 'a1b2c3d4e5f6g7h8i9j0k1l2',
  'GitHub token': 't = ' + 'ghp_' + 'a'.repeat(36),
  'AWS access key': 'k = ' + 'AKIA' + 'ABCDEFGHIJKLMNOP',
  'home path (Windows)': 'C:' + '\\Users\\' + 'realperson\\Desktop',
  'home path (Mac/Linux)': 'see ' + '/Users/' + 'realperson/Documents',
  '*.ts.net name': 'host my-pc.tail1234' + '.ts.net',
  'Tailscale address (100.64.0.0/10)': 'ip 100.' + '90.1.2',
};

function fixture(files) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'priv-'));
  for (const [f, c] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(d, f)), { recursive: true }); fs.writeFileSync(path.join(d, f), c); }
  return d;
}
const rm = (d) => fs.rmSync(d, { recursive: true, force: true });

test('every rule fires on a seeded leak and reports the rule', () => {
  for (const [rule, text] of Object.entries(leaks)) {
    const r = scanText('ok line\n' + text);
    assert.ok(r.some((x) => x.rule === rule && x.line === 2), rule);
  }
});

test('clean text, other 100.x addresses, CIDR notes and placeholders pass', () => {
  for (const t of ['version 1.0.0', 'ip 100.' + '10.1.2', 'range 100.64.0.0/10', 'C:\\Users\\<name>\\x', '/Users/<you>/x', 'logo@2x.png', 'user@example.' + 'com privacy:allow']) {
    assert.deepEqual(scanText(t), [], t);
  }
});

test('CLI on a temp fixture: leak fails with file:line and rule, clean passes', () => {
  const bad = fixture({ 'src/a.js': 'x\n' + leaks['email address'] + '\n' });
  const good = fixture({ 'src/a.js': 'hello\n' });
  try {
    const r = spawnSync(process.execPath, [cli, '--root', bad], { encoding: 'utf8' });
    assert.equal(r.status, 1);
    assert.match(r.stdout, /src\/a\.js:2 {2}\[email address\]/);
    assert.ok(!r.stdout.includes('gmail'), 'matched text is never printed');
    assert.equal(spawnSync(process.execPath, [cli, '--root', good]).status, 0);
  } finally { rm(bad); rm(good); }
});

test('private names list: hits fail, name is never printed, list may live outside the tree or in env', () => {
  const secret = 'zorblax' + 'quux';
  const d = fixture({ 'a.txt': 'fine\nmy friend ' + secret + ' said hi\n', 'b.txt': 'nothing' });
  const names = fixture({ 'names.txt': '# private\n' + secret + '\n' });
  try {
    const nf = path.join(names, 'names.txt');
    const r = spawnSync(process.execPath, [cli, '--root', d, '--names', nf], { encoding: 'utf8' });
    assert.equal(r.status, 1);
    assert.match(r.stdout, /a\.txt:2 {2}\[private names list\]/);
    assert.ok(!r.stdout.toLowerCase().includes(secret) && !r.stderr.includes(secret));
    const e = spawnSync(process.execPath, [cli, '--root', d], { encoding: 'utf8', env: { ...process.env, HARI_PRIVATE_NAMES_FILE: nf } });
    assert.equal(e.status, 1);
    assert.equal(spawnSync(process.execPath, [cli, '--root', d], { encoding: 'utf8', env: { ...process.env, HARI_PRIVATE_NAMES_FILE: '' } }).status, 0);
    // a name inside a file NAME is caught without printing it
    const p = fixture({ ['notes-' + secret + '.txt']: 'x' });
    try { const q = spawnSync(process.execPath, [cli, '--root', p, '--names', nf], { encoding: 'utf8' }); assert.equal(q.status, 1); assert.ok(!q.stdout.includes(secret)); } finally { rm(p); }
  } finally { rm(d); rm(names); }
});

test('allow-list: a fake value is skipped, a file pattern skips a file', () => {
  const d = fixture({ 'a.js': 'ip 100.' + '90.1.2\n', 'docs/x.md': leaks['email address'] + '\n', 'scripts/privacy-allow.txt': '100.90.1.\ndocs/**\n' });
  try { assert.equal(spawnSync(process.execPath, [cli, '--root', d], { encoding: 'utf8' }).status, 0); } finally { rm(d); }
});

test('--staged scans only what is staged', () => {
  const d = fixture({ 'a.txt': 'clean\n' });
  const g = (...a) => spawnSync('git', a, { cwd: d, encoding: 'utf8' });
  try {
    if (g('init', '-q').status !== 0) return;
    g('add', '-A'); g('-c', 'user.name=t', '-c', 'user.email=t@example.test', 'commit', '-qm', 'i');
    fs.writeFileSync(path.join(d, 'leak.txt'), 'a\nb\n' + leaks['GitHub token'] + '\n');
    assert.equal(run(d, { staged: true }).ok, true); // not staged yet
    g('add', 'leak.txt');
    const r = run(d, { staged: true });
    assert.equal(r.ok, false); assert.deepEqual(r.findings.map((f) => [f.file, f.line, f.rule]), [['leak.txt', 3, 'GitHub token']]);
  } finally { rm(d); }
});

test('passes on the current tree', () => {
  const r = spawnSync(process.execPath, [cli], { encoding: 'utf8', env: { ...process.env, HARI_PRIVATE_NAMES_FILE: '' } });
  assert.equal(r.status, 0, r.stdout);
});
