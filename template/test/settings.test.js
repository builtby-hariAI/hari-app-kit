// Built by Hari - MIT License
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createSettings } = require('../src/settings');

test('settings default, validate and persist', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'set-'));
  const file = path.join(dir, 's.json');
  const s = createSettings(file);
  assert.equal(s.get().showBuiltByHari, true);
  assert.equal(s.set('showBuiltByHari', false), true);
  assert.equal(s.set('nope', 1), false);
  assert.equal(s.set('beta', 'yes'), false);
  assert.equal(createSettings(file).get().showBuiltByHari, false);
  fs.rmSync(dir, { recursive: true });
});
