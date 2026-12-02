// Built by Hari - MIT License
'use strict';
// Runs the one-click PowerShell tests (Windows only): a fake legacy install in a temp tree, fake tasks/processes/elevation, never the real PC.
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

test('one-click setup: PowerShell test script passes', { skip: process.platform !== 'win32', timeout: 600000 }, () => {
  const ps = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const r = spawnSync(ps, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(__dirname, 'oneclick.test.ps1')], { encoding: 'utf8' });
  assert.strictEqual(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /\d+ passed, 0 failed/);
});