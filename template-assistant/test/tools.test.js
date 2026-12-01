// Built by Hari - MIT License
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createTools } = require('../src/core/tools');
const { timeTool, notesTool, openUrlTool } = require('../src/core/tools-builtin');
const { createAssistant } = require('../src/core/assistant');
const { createMemory } = require('../src/core/memory');
const { createRouter } = require('../src/core/router');

const dir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'tools-'));
const readNotes = (file) => JSON.parse(fs.readFileSync(file, 'utf8')).notes.map((n) => n.text);

test('a mutating tool without undo is refused at registration', () => {
  assert.throws(() => createTools().register({ name: 'bad', mutating: true, run() {} }), /undo/);
});

test('notes: undo reverses calls newest first and says so when empty', async () => {
  const file = path.join(dir(), 'notes.json');
  const t = createTools(); t.register(notesTool({ file }));
  await t.invoke('notes', { action: 'add', text: 'one' });
  await t.invoke('notes', { action: 'add', text: 'two' });
  assert.deepStrictEqual(readNotes(file), ['one', 'two']);
  assert.strictEqual(t.canUndo(), true);
  assert.deepStrictEqual(await t.undo(), { ok: true, undone: 'notes' });
  assert.deepStrictEqual(readNotes(file), ['one']);
  await t.undo();
  assert.deepStrictEqual(readNotes(file), []);
  assert.strictEqual((await t.undo()).ok, false);
});

test('read-only tools are not added to the undo history', async () => {
  const t = createTools(); t.register(timeTool({ now: () => new Date(0) }));
  assert.ok((await t.invoke('time')).ok);
  assert.strictEqual(t.canUndo(), false);
});

test('open_url: declined without a yes, https only, runs on yes', async () => {
  const opened = [];
  const t = createTools(); t.register(openUrlTool({ open: async (u) => opened.push(u) }));
  assert.strictEqual((await t.invoke('open_url', { url: 'https://example.com' })).declined, true);
  assert.strictEqual((await t.invoke('open_url', { url: 'https://example.com' }, { confirm: async () => false })).declined, true);
  assert.deepStrictEqual(opened, []);
  const bad = await t.invoke('open_url', { url: 'file:///c:/secret' }, { confirm: async () => true });
  assert.strictEqual(bad.ok, false);
  const ok = await t.invoke('open_url', { url: 'https://example.com/a' }, { confirm: async (c) => /example\.com/.test(c.description) });
  assert.strictEqual(ok.ok, true);
  assert.deepStrictEqual(opened, ['https://example.com/a']);
});

test('assistant: memory is only proposed, and a brain TOOL line still needs the yes', async () => {
  const memory = createMemory({ file: path.join(dir(), 'm.json') });
  const tools = createTools(); const opened = [];
  tools.register(openUrlTool({ open: async (u) => opened.push(u) }));
  const brain = { id: 'b', ask: async () => ({ text: 'Sure.\nREMEMBER: likes jazz\nTOOL: open_url {"url":"https://example.com"}' }) };
  const a = createAssistant({ router: createRouter({ providers: [brain] }), memory, tools, getPersonality: () => 'be nice' });
  const r1 = await a.handle('/remember my cat is Bo');
  assert.strictEqual(r1.proposals.length, 1);
  const r2 = await a.handle('hello', { confirm: async () => false });
  assert.strictEqual(r2.proposals[0].text, 'likes jazz');
  assert.match(r2.text, /did not do that/);
  assert.deepStrictEqual(opened, []);
  assert.deepStrictEqual(await memory.list(), []);
});
