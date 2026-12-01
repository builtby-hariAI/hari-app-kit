// Built by Hari - MIT License
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { createVoice } = require('../src/core/voice');

test('voice exposes no wake or always-listen API', () => {
  const v = createVoice({ stt: { start: async () => {}, stop: async () => '' }, wake: { start() {}, stop() {} } });
  const names = Object.keys(v).concat(Object.keys(v.available()));
  assert.deepStrictEqual(names.filter((n) => /wake|always|hotword|continuous|ambient/i.test(n)), []);
  assert.strictEqual(typeof v.press, 'function');
  assert.strictEqual(typeof v.release, 'function');
});

test('voice.js and main.js carry no wake-word code', () => {
  for (const f of ['../src/core/voice.js', '../src/main.js']) {
    const src = fs.readFileSync(path.join(__dirname, f), 'utf8').replace(/\/\/.*$/gm, '');
    assert.ok(!/wake|hotword|alwaysListen|continuous/i.test(src), f);
  }
});
