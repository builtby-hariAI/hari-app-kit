// Built by Hari - MIT License
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const A = require('./appcast.js');

const SIG = Buffer.alloc(64, 7).toString('base64'); // 88 chars ending ==
const base = { version: '1.0.0', url: 'https://github.com/o/r/releases/download/v1.0.0/A-1.0.0-mac.zip', length: 1234, edSignature: SIG, date: '2026-01-02T03:04:05Z' };
const count = (x) => (x.match(/<item>/g) || []).length;

test('parseSignOutput reads sign_update output', () => {
  assert.deepStrictEqual(A.parseSignOutput('sparkle:edSignature="' + SIG + '" length="999"'), { edSignature: SIG, length: 999 });
  assert.throws(() => A.parseSignOutput('nothing'));
});

test('new feed validates; stable has no channel tag, beta has one', () => {
  let x = A.addItem(null, base, { appTitle: 'A' });
  x = A.addItem(x, { ...base, version: '1.1.0-beta.1', channel: 'beta', minOs: '14.0', notesHtml: '<p>Hi</p>' });
  assert.deepStrictEqual(A.validate(x), []);
  const items = x.match(/<item>[\s\S]*?<\/item>/g);
  assert.strictEqual(items.length, 2);
  assert.ok(items[0].includes('<sparkle:channel>beta</sparkle:channel>'));
  assert.ok(items[0].includes('<sparkle:minimumSystemVersion>14.0'));
  assert.ok(items[0].includes('<![CDATA[<p>Hi</p>]]>'));
  assert.ok(!items[1].includes('sparkle:channel'));
  assert.ok(items[1].includes('length="1234"') && items[1].includes('sparkle:edSignature="' + SIG + '"'));
});

test('same version+channel is replaced, not duplicated; other items kept', () => {
  let x = A.addItem(null, base);
  x = A.addItem(x, { ...base, version: '1.0.1', length: 777 });
  x = A.addItem(x, { ...base, length: 5555 });
  assert.strictEqual(count(x), 2);
  assert.ok(x.includes('length="5555"'));
  assert.ok(!x.includes('length="1234"'));
  assert.deepStrictEqual(A.validate(x), []);
});

test('same version may exist in both channels', () => {
  let x = A.addItem(null, base);
  x = A.addItem(x, { ...base, channel: 'beta' });
  assert.strictEqual(count(x), 2);
});

test('rejects bad input', () => {
  assert.throws(() => A.renderItem({ ...base, url: 'http://x/y.zip' }), /https/);
  assert.throws(() => A.renderItem({ ...base, length: 0 }), /length/);
  assert.throws(() => A.renderItem({ ...base, channel: 'nightly' }), /channel/);
  assert.throws(() => A.renderItem({ ...base, edSignature: '' }), /edSignature/);
});

test('validate catches problems', () => {
  const good = A.addItem(null, base);
  assert.ok(A.validate(good.replace('</channel>', '')).length);
  assert.ok(A.validate(good.replace(SIG, 'short')).some((e) => /edSignature/.test(e)));
  assert.ok(A.validate(good.replace(/ length="\d+"/, '')).some((e) => /length/.test(e)));
  assert.ok(A.validate(good.replace('https://github', 'http://github')).some((e) => /https/.test(e)));
  assert.ok(A.validate(good.replace(/<sparkle:minimumSystemVersion>.*<\/sparkle:minimumSystemVersion>/, '')).some((e) => /minimumSystemVersion/.test(e)));
  assert.ok(A.validate(good.replace('xmlns:sparkle', 'xmlns:spark')).length);
  assert.ok(A.validate('<rss version="2.0"><channel></rss>').length);
  assert.ok(A.validate('not xml').length);
  assert.ok(A.validate(good.replace('<title>1.0.0', '<title>a & b ')).some((e) => /bare &/.test(e)));
});

test('duplicate version/channel in a hand-edited file is flagged', () => {
  const x = A.addItem(null, base);
  const item = x.match(/<item>[\s\S]*?<\/item>/)[0];
  assert.ok(A.validate(x.replace('</channel>', item + '\n</channel>')).some((e) => /duplicate/.test(e)));
});

test('notes: text is escaped and "]]>" cannot break CDATA', () => {
  assert.strictEqual(A.notesToHtml('# New\n- a <b>\n- c', false), '<p>New</p>\n<ul><li>a &lt;b&gt;</li><li>c</li></ul>');
  const x = A.addItem(null, { ...base, notesHtml: 'x ]]> y' });
  assert.deepStrictEqual(A.validate(x), []);
});

test('title with markup characters is escaped', () => {
  const x = A.addItem(null, { ...base, title: 'A & <B>' });
  assert.ok(x.includes('A &amp; &lt;B&gt;'));
  assert.deepStrictEqual(A.validate(x), []);
});

test('CLI add + validate, length taken from the file', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'appcast-'));
  try {
    const zip = path.join(d, 'a.zip'); fs.writeFileSync(zip, 'x'.repeat(321));
    const notes = path.join(d, 'n.md'); fs.writeFileSync(notes, '- fixed it\n');
    const f = path.join(d, 'appcast.xml');
    const cli = path.join(__dirname, 'appcast.js');
    const r = spawnSync(process.execPath, [cli, 'add', '--appcast', f, '--version', '2.0.0', '--channel', 'beta', '--url', 'https://example.com/a.zip',
      '--file', zip, '--sign-output', 'sparkle:edSignature="' + SIG + '" length="1"', '--notes-file', notes, '--app-title', 'A'], { encoding: 'utf8' });
    assert.strictEqual(r.status, 0, r.stderr);
    const xml = fs.readFileSync(f, 'utf8');
    assert.ok(xml.includes('length="321"') && xml.includes('<li>fixed it</li>'));
    assert.strictEqual(spawnSync(process.execPath, [cli, 'validate', f]).status, 0);
    fs.writeFileSync(f, xml.replace('</rss>', ''));
    assert.strictEqual(spawnSync(process.execPath, [cli, 'validate', f]).status, 1);
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});
