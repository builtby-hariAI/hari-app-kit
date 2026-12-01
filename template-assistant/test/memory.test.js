// Built by Hari - MIT License
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createMemory } = require('../src/core/memory');

const tmp = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mem-')), 'memory.json');

test('propose saves nothing: no file, empty list, until confirmed', async () => {
  const file = tmp(); const m = createMemory({ file });
  const p = m.propose('likes tea');
  assert.ok(p.id);
  assert.strictEqual(fs.existsSync(file), false);
  assert.deepStrictEqual(await m.list(), []);
  assert.strictEqual(m.listPending().length, 1);
});

test('confirm saves to disk and survives a restart', async () => {
  const file = tmp(); const m = createMemory({ file });
  const p = m.propose('likes tea');
  const saved = await m.confirm(p.id);
  assert.strictEqual(saved.text, 'likes tea');
  assert.strictEqual(m.listPending().length, 0);
  const again = createMemory({ file });
  assert.deepStrictEqual((await again.list()).map((i) => i.text), ['likes tea']);
});

test('reject drops the proposal and never writes', async () => {
  const file = tmp(); const m = createMemory({ file });
  const p = m.propose('secret');
  assert.strictEqual(m.reject(p.id), true);
  assert.strictEqual(await m.confirm(p.id), null);
  assert.strictEqual(fs.existsSync(file), false);
});

test('a proposal that was not confirmed is gone after a restart', () => {
  const file = tmp(); const m = createMemory({ file });
  m.propose('maybe');
  assert.strictEqual(createMemory({ file }).listPending().length, 0);
});

test('forget removes a saved item; empty text is not proposed; text is capped', async () => {
  const file = tmp(); const m = createMemory({ file });
  assert.strictEqual(m.propose('   '), null);
  const p = m.propose('x'.repeat(2000));
  assert.strictEqual(p.text.length, 500);
  await m.confirm(p.id);
  const [item] = await m.list();
  assert.strictEqual(await m.forget(item.id), true);
  assert.strictEqual(await m.forget(item.id), false);
  assert.deepStrictEqual(await m.list(), []);
});
