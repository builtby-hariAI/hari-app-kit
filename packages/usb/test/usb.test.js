// Built by Hari - MIT License
'use strict';
// Runs the plain PowerShell test script (Windows only) so `npm test` covers the USB installer too.
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

test('usb installer: PowerShell test script passes', { skip: process.platform !== 'win32' }, () => {
  const r = spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(__dirname, 'usb.test.ps1')], { encoding: 'utf8' });
  assert.strictEqual(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /\d+ passed, 0 failed/);
});

test('usb installer: root cmd is tiny and only launches the real launcher', () => {
  const src = require('node:fs').readFileSync(path.join(__dirname, '..', 'scripts', 'make-usb.ps1'), 'utf8');
  const m = /\$rootCmd = @'\r?\n([\s\S]*?)\r?\n'@/.exec(src);
  assert.ok(m, 'root cmd here-string found');
  assert.ok(m[1].split(/\r?\n/).length <= 12);
  assert.match(m[1], /Hari Apps\\Launcher\\Launcher\.ps1/);
  assert.doesNotMatch(m[1], /del |rmdir|format |reg /i);
});
