// Built by Hari - MIT License
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { sanitizeFileName, uniquePath } = require('../src/safe-name');

test('path traversal and directories are stripped', () => {
  assert.equal(sanitizeFileName('../../etc/passwd'), 'passwd');
  assert.equal(sanitizeFileName('..\\..\\Windows\\system32\\evil.dll'), 'evil.dll');
  assert.equal(sanitizeFileName('/abs/path/a.txt'), 'a.txt');
  assert.equal(sanitizeFileName('photos/2024/img.jpg'), 'img.jpg');
  assert.equal(sanitizeFileName('..'), 'file');
});

test('reserved characters, device names, dots, controls', () => {
  assert.equal(sanitizeFileName('a<b>:c"d|e?f*.txt'), 'a_b__c_d_e_f_.txt');
  assert.equal(sanitizeFileName('CON.txt'), '_CON.txt');
  assert.equal(sanitizeFileName('nul'), '_nul');
  assert.equal(sanitizeFileName('  .hidden. '), 'hidden');
  assert.equal(sanitizeFileName('a\u0000b\nc.txt'), 'a_b_c.txt');
  assert.equal(sanitizeFileName(''), 'file');
  assert.equal(sanitizeFileName(null), 'file');
});

test('long names are bounded and keep the extension', () => {
  const n = sanitizeFileName('x'.repeat(500) + '.pdf');
  assert.ok(n.length <= 180);
  assert.ok(n.endsWith('.pdf'));
});

test('uniquePath never overwrites and stays inside the folder', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'nearby-'));
  try {
    fs.writeFileSync(path.join(d, 'a.txt'), '1');
    assert.equal(path.basename(uniquePath(d, 'a.txt')), 'a (1).txt');
    assert.equal(path.dirname(uniquePath(d, '../../x.txt')), path.resolve(d));
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});
