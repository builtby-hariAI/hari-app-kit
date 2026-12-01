// Built by Hari - MIT License
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const cp = require('node:child_process');
const { createClaudeCliProvider, findClaude } = require('../src/core/providers/claude-cli');

const FAKE = path.join(__dirname, 'fixtures', 'fake-claude.js');
const info = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'fc-')), 'info.json');
// bin = node and args = [fake script]: the provider then runs `node fake-claude.js -p --output-format text`.
const make = (mode, infoFile, extra = {}) => createClaudeCliProvider({
  bin: process.execPath, args: [FAKE], env: { ...process.env, FAKE_MODE: mode, FAKE_INFO: infoFile }, ...extra,
});

test('runs with shell:false, an empty cwd, the prompt on stdin, and returns the text', async () => {
  const f = info(); let seen;
  const spy = (file, args, opts) => { seen = { file, args, opts }; return cp.spawn(file, args, opts); };
  const out = await make('echo', f, { spawn: spy }).ask({ system: 'SYS', prompt: 'hello there' });
  assert.strictEqual(out.text, 'echo:SYS\n\n---\n\nhello there');
  assert.strictEqual(seen.opts.shell, false);
  assert.ok(!seen.args.includes('hello there'), 'prompt must not be on the command line');
  assert.deepStrictEqual(seen.args.slice(-3), ['-p', '--output-format', 'text']);
  assert.strictEqual(seen.opts.windowsHide, true);
  const i = JSON.parse(fs.readFileSync(f, 'utf8'));
  assert.strictEqual(fs.realpathSync(i.cwd), fs.realpathSync(seen.opts.cwd));
  assert.match(path.basename(seen.opts.cwd), /^assistant-empty-/);
  assert.notStrictEqual(fs.realpathSync(i.cwd), fs.realpathSync(process.cwd()));
});

test('the empty working folder is removed afterwards', async () => {
  let cwd;
  await make('echo', info(), { spawn: (a, b, o) => { cwd = o.cwd; return cp.spawn(a, b, o); } }).ask({ prompt: 'x' });
  await new Promise((r) => setTimeout(r, 300));
  assert.strictEqual(fs.existsSync(cwd), false);
});

test('a hung claude is killed when the timeout hits', async () => {
  const f = info(); const t0 = Date.now();
  await assert.rejects(make('hang', f, { timeoutMs: 2500 }).ask({ prompt: 'x' }), /timed out/);
  assert.ok(Date.now() - t0 < 9000);
  const { pid } = JSON.parse(fs.readFileSync(f, 'utf8'));
  await new Promise((r) => setTimeout(r, 500));
  assert.throws(() => process.kill(pid, 0), 'the fake claude process must be dead');
});

test('a non-zero exit is an error that carries stderr', async () => {
  await assert.rejects(make('fail', info()).ask({ prompt: 'x' }), /code 3: boom/);
});

test('available() is false when no claude is on PATH, and a missing binary rejects', async () => {
  const none = createClaudeCliProvider({ env: { PATH: path.join(os.tmpdir(), 'nope') } });
  assert.strictEqual(await none.available(), false);
  await assert.rejects(none.ask({ prompt: 'x' }), /not installed/);
  assert.strictEqual(findClaude({ PATH: '' }), null);
});
