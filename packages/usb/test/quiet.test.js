// Built by Hari - MIT License
'use strict';
// Static checks for the AI-install pieces (quiet mode wiring, INSTALL-WITH-AI.md, the Hari-flavour switch).
// The behaviour itself (argument parsing, signature refusal, skip logic, exit codes) is tested in usb.test.ps1.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const usb = path.join(__dirname, '..');
const read = (...p) => fs.readFileSync(path.join(usb, ...p), 'utf8');

test('root cmd: arguments go to the launcher and its exit code comes back; no arguments = the window', () => {
  const m = /\$rootCmd = @'\r?\n([\s\S]*?)\r?\n'@/.exec(read('scripts', 'make-usb.ps1'));
  assert.ok(m);
  assert.match(m[1], /%\*/);
  assert.match(m[1], /exit \/b %ERRORLEVEL%/);
  assert.match(m[1], /if "%~1"==""/);
  assert.match(m[1], /-WindowStyle Hidden/);
});

test('launcher: quiet mode refuses -AllowUnsigned and never goes online', () => {
  const l = read('launcher', 'Launcher.ps1');
  assert.match(l, /-AllowUnsigned is not allowed in quiet mode/);
  const core = read('launcher', 'HariApps.Core.ps1');
  const fn = core.slice(core.indexOf('function Invoke-HariQuiet'));
  assert.doesNotMatch(fn, /Invoke-WebRequest|Invoke-RestMethod|Get-OnlineLatest|Start-Process/);
});

test('INSTALL-WITH-AI.md: written for an agent with the command, trust rule, exit codes and failure rule', () => {
  const md = read('INSTALL-WITH-AI.md');
  assert.ok(md.startsWith('<!-- hari-apps-install-with-ai -->'));
  assert.ok(md.includes('Follow INSTALL-WITH-AI.md on this USB stick'));
  assert.ok(md.includes('New PC - Click me.cmd" /quiet'));
  assert.ok(md.includes('/only pcm'));
  for (const n of [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]) assert.ok(md.includes(`| ${n} |`), `exit code row ${n}`);
  assert.match(md, /never disable, skip or work around the signature check/i);
  assert.match(md, /no admin/i);
  assert.match(md, /no network downloads/i);
  assert.match(md, /\*\*Stop\.\*\*/);
  assert.doesNotMatch(md, /[A-Za-z]:\\Users\\|claude|anthropic/i, 'nothing machine-specific, no AI credit');
});

test('INSTALL-WITH-AI.md: says plainly what is and is not signed, carries the hard rules, covers UAC and both setups', () => {
  const md = read('INSTALL-WITH-AI.md');
  assert.doesNotMatch(md, /signed launcher/i, 'must not claim a signed launcher');
  assert.match(md, /NOT signed/);
  assert.match(md, /only as trustworthy as the stick/i);
  assert.match(md, /Hard rules:/);
  assert.match(md, /Windows approval prompts?/i);
  assert.match(md, /never try to click it/i);
  assert.match(md, /click Yes yourself/i);
  assert.ok(md.includes('New PC - Click me.cmd') && md.includes("Click me - <Name>'s PC.cmd"));
  assert.ok(md.includes('%SystemRoot%\\System32\\WindowsPowerShell\\v1.0\\powershell.exe'));
  for (const s of ['/nosensors', '/noopen', '/nocenter', '/dryrun']) assert.ok(md.includes(s), s);
});

test('package.json: the test script uses a glob (node --test <directory> fails on Node 24)', () => {
  const pkg = JSON.parse(read('package.json'));
  assert.ok(pkg.scripts && pkg.scripts.test, 'has a test script');
  assert.match(pkg.scripts.test, /test\/\*\.test\.js/);
  assert.doesNotMatch(pkg.scripts.test, /node --test test\/?$/);
});

test('no computer name is hard-coded in the scripts (profiles are data on the stick)', () => {
  for (const f of [['launcher', 'Launcher.ps1'], ['launcher', 'HariApps.Core.ps1'], ['scripts', 'make-usb.ps1']]) {
    assert.doesNotMatch(read(...f), /-PC\d/i, f.join('/'));
  }
});

test('make-usb.ps1: Hari flavour only with -IncludeHariBuild; INSTALL-WITH-AI.md goes to the stick root', () => {
  const s = read('scripts', 'make-usb.ps1');
  assert.match(s, /\[switch\]\$IncludeHariBuild/);
  assert.match(s, /if \(\$IncludeHariBuild\) \{ \$hariBuild = /);
  assert.ok(s.includes("'^HariAI-Setup-(\\d.*)\\.exe$'"), 'friend pattern excludes HariAI-Hari-Setup-*');
  assert.ok(s.includes("'INSTALL-WITH-AI.md'"));
});
