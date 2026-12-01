// Built by Hari - MIT License
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { check, evalExpr, classify } = require('../licence-check');

// Build a fake app: deps = { name: {license?, licenses?, deps?, optional?, version?} }, devDeps never walked.
function mkApp(deps, { dev = {} } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lic-'));
  const write = (name, def) => {
    const d = path.join(dir, 'node_modules', name); fs.mkdirSync(d, { recursive: true });
    const pkg = { name, version: def.version || '1.0.0' };
    if ('license' in def) pkg.license = def.license;
    if (def.licenses) pkg.licenses = def.licenses;
    if (def.deps) pkg.dependencies = Object.fromEntries(Object.keys(def.deps).map((n) => [n, '*']));
    if (def.optional) pkg.optionalDependencies = Object.fromEntries(Object.keys(def.optional).map((n) => [n, '*']));
    fs.writeFileSync(path.join(d, 'package.json'), JSON.stringify(pkg));
    for (const [n, c] of Object.entries(def.deps || {})) write(n, c);
    for (const [n, c] of Object.entries(def.optional || {})) if (c) write(n, c);
  };
  for (const [n, d] of Object.entries({ ...deps, ...dev })) write(n, d);
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'app', version: '0.0.0', dependencies: Object.fromEntries(Object.keys(deps).map((n) => [n, '*'])), devDependencies: Object.fromEntries(Object.keys(dev).map((n) => [n, '*'])) }));
  return dir;
}
const run = (dir, fn) => { try { return fn(dir); } finally { fs.rmSync(dir, { recursive: true, force: true }); } };

test('classify and SPDX expressions', () => {
  for (const l of ['MIT', 'ISC', 'Apache-2.0', 'BSD-3-Clause', 'BlueOak-1.0.0', 'MPL-2.0']) assert.equal(classify(l), 'ok', l);
  for (const l of ['GPL-3.0', 'GPL-2.0-only', 'AGPL-3.0', 'LGPL-3.0-or-later', 'CC-BY-NC-4.0', 'UNLICENSED', 'SEE LICENSE IN x', 'GPL-3.0+']) assert.equal(classify(l), 'bad', l);
  assert.equal(classify('Some-Weird-1.0'), 'unknown');
  assert.equal(evalExpr('(MIT OR GPL-3.0)').ok, true);
  assert.equal(evalExpr('MIT AND GPL-3.0').ok, false);
  assert.equal(evalExpr('(MIT OR Apache-2.0) AND ISC').ok, true);
  assert.equal(evalExpr('Apache-2.0 AND LGPL-3.0-or-later').ok, false);
  assert.equal(evalExpr('').ok, false);
});

test('a clean production tree passes; dev dependencies are not walked', () => {
  const r = run(mkApp({ a: { license: 'MIT', deps: { b: { license: 'ISC' } } } }, { dev: { devtool: { license: 'GPL-3.0' } } }), check);
  assert.equal(r.ok, true); assert.equal(r.checked, 2);
});

test('GPL, AGPL, LGPL, NC, UNLICENSED, missing and unknown licences fail, even deep in the tree', () => {
  for (const lic of ['GPL-3.0', 'AGPL-3.0-only', 'LGPL-2.1', 'CC-BY-NC-SA-4.0', 'UNLICENSED', undefined, 'Totally-Custom']) {
    const def = lic === undefined ? {} : { license: lic };
    const r = run(mkApp({ a: { license: 'MIT', deps: { deep: { license: 'MIT', deps: { bad: def } } } } }), check);
    assert.equal(r.ok, false, String(lic));
    assert.equal(r.problems[0].pkg, 'bad@1.0.0');
  }
});

test('old "licenses" array and {type} object forms are read', () => {
  const r = run(mkApp({ a: { licenses: [{ type: 'MIT' }, { type: 'GPL-3.0' }] }, b: { license: { type: 'GPL-3.0' } } }), check);
  assert.equal(r.ok, false); // a is "MIT OR GPL" (ok), b is GPL (bad)
  assert.deepEqual(r.problems.map((p) => p.pkg), ['b@1.0.0']);
});

test('allowlist: a reviewed exception passes (by name or name@version) and is reported', () => {
  const mk = () => mkApp({ a: { license: 'MIT', deps: { lib: { license: 'LGPL-3.0-or-later', version: '2.0.0' } } } });
  assert.equal(run(mk(), (d) => check(d)).ok, false);
  const r1 = run(mk(), (d) => check(d, { allow: { 'lib@2.0.0': 'reviewed, separate .dll' } }));
  assert.equal(r1.ok, true); assert.equal(r1.allowed[0].reason, 'reviewed, separate .dll');
  assert.equal(run(mk(), (d) => check(d, { allow: { lib: 'ok' } })).ok, true);
  assert.equal(run(mk(), (d) => check(d, { allow: { 'lib@1.0.0': 'other version' } })).ok, false);
});

test('missing optional dependencies are fine, missing required ones fail, no node_modules is an error', () => {
  assert.equal(run(mkApp({ a: { license: 'MIT', optional: { fsevents: null } } }), check).ok, true);
  const d = mkApp({ a: { license: 'MIT', deps: { gone: { license: 'MIT' } } } });
  fs.rmSync(path.join(d, 'node_modules', 'gone'), { recursive: true });
  assert.equal(run(d, check).ok, false);
  const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'lic-'));
  fs.writeFileSync(path.join(empty, 'package.json'), '{"name":"x"}');
  try { assert.throws(() => check(empty), /node_modules/); } finally { fs.rmSync(empty, { recursive: true, force: true }); }
});

test('CLI exit codes: 0 clean, 1 findings, 2 cannot run; --allow file works', () => {
  const cli = path.join(__dirname, '..', 'licence-check.js');
  const bad = mkApp({ a: { license: 'GPL-3.0' } });
  try {
    assert.equal(spawnSync(process.execPath, [cli, bad]).status, 1);
    const af = path.join(bad, 'allow.json'); fs.writeFileSync(af, JSON.stringify({ a: 'reviewed' }));
    assert.equal(spawnSync(process.execPath, [cli, bad, '--allow', af]).status, 0);
    assert.equal(spawnSync(process.execPath, [cli, path.join(bad, 'nope')]).status, 2);
  } finally { fs.rmSync(bad, { recursive: true, force: true }); }
});

test('every kit package.json says MIT and Built by Hari', () => {
  const pk = path.join(__dirname, '..', '..', 'packages');
  for (const n of fs.readdirSync(pk)) {
    const f = path.join(pk, n, 'package.json'); if (!fs.existsSync(f)) continue;
    const j = JSON.parse(fs.readFileSync(f, 'utf8'));
    assert.equal(j.license, 'MIT', n); assert.equal(j.author, 'Built by Hari', n);
  }
});

test('--npm-ls gate: passes the current tree, fails on a seeded GPL package in a temp fixture', () => {
  const cli = path.join(__dirname, '..', 'licence-check.js');
  const root = path.join(__dirname, '..', '..');
  assert.equal(spawnSync(process.execPath, [cli, root, '--npm-ls'], { encoding: 'utf8' }).status, 0);
  const ok = mkApp({ a: { license: 'MIT' } });
  const bad = mkApp({ a: { license: 'MIT', deps: { b: { license: 'AGPL-3.0-only' } } } });
  const nc = mkApp({ a: { license: 'CC-BY-NC-4.0' } });
  try {
    assert.equal(spawnSync(process.execPath, [cli, ok, '--npm-ls']).status, 0);
    const r = spawnSync(process.execPath, [cli, bad, '--npm-ls'], { encoding: 'utf8' });
    assert.equal(r.status, 1); assert.match(r.stdout, /b@1\.0\.0/);
    assert.equal(spawnSync(process.execPath, [cli, nc, '--npm-ls']).status, 1);
  } finally { for (const d of [ok, bad, nc]) fs.rmSync(d, { recursive: true, force: true }); }
});
