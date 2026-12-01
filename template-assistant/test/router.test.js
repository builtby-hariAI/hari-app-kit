// Built by Hari - MIT License
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { createRouter, AllProvidersFailedError } = require('../src/core/router');
const { createLocalModelProvider } = require('../src/core/providers/local-model');
const { createHubProvider } = require('../src/core/providers/hub');

const fake = (id, { avail = true, text = id + ' says hi', fail } = {}) => ({
  id,
  calls: 0,
  available: async () => avail,
  async ask() { this.calls++; if (fail) throw new Error(fail); return { text }; },
});

test('tries providers in the configured order', async () => {
  const a = fake('a'); const b = fake('b');
  const r = createRouter({ providers: [a, b], order: ['b', 'a'] });
  const out = await r.ask({ prompt: 'hi' });
  assert.strictEqual(out.provider, 'b');
  assert.strictEqual(a.calls, 0);
});

test('falls back past an unavailable and a failing provider', async () => {
  const a = fake('a', { avail: false }); const b = fake('b', { fail: 'boom' }); const c = fake('c');
  const out = await createRouter({ providers: [a, b, c] }).ask({ prompt: 'x' });
  assert.strictEqual(out.provider, 'c');
  assert.deepStrictEqual(out.tried.map((t) => [t.id, t.ok]), [['a', false], ['b', false], ['c', true]]);
  assert.strictEqual(out.tried[1].error, 'boom');
});

test('an empty answer counts as a failure and falls through', async () => {
  const out = await createRouter({ providers: [fake('a', { text: '  ' }), fake('b')] }).ask({});
  assert.strictEqual(out.provider, 'b');
});

test('setOrder changes the order, ignores unknown ids and duplicates', async () => {
  const r = createRouter({ providers: [fake('a'), fake('b')] });
  assert.deepStrictEqual(r.setOrder(['b', 'zzz', 'b', 'a']), ['b', 'a']);
  assert.strictEqual((await r.ask({})).provider, 'b');
  r.setOrder(['a']);
  assert.strictEqual((await r.ask({})).provider, 'a');
});

test('throws AllProvidersFailedError listing every attempt', async () => {
  const r = createRouter({ providers: [fake('a', { fail: 'x' }), fake('b', { avail: false })] });
  await assert.rejects(r.ask({}), (e) => e instanceof AllProvidersFailedError && e.tried.length === 2 && /a: x/.test(e.message));
  await assert.rejects(createRouter({ providers: [] }).ask({}), AllProvidersFailedError);
});

test('stub providers are unavailable until plugged in, then answer', async () => {
  const hub = createHubProvider(); const bare = createLocalModelProvider();
  assert.strictEqual(await hub.available(), false);
  assert.strictEqual(await bare.available(), false);
  await assert.rejects(bare.ask({}));
  const r = createRouter({ providers: [hub, createLocalModelProvider({ generate: async () => 'local!' })], order: ['hub', 'local'] });
  assert.strictEqual((await r.ask({})).text, 'local!');
});

test('rejects duplicate ids and malformed providers', () => {
  assert.throws(() => createRouter({ providers: [fake('a'), fake('a')] }));
  assert.throws(() => createRouter({ providers: [{ id: 'x' }] }));
});
