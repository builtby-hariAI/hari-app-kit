// Built by Hari - MIT License
'use strict';
// Fuzz: Nearby wire parsing (info, prepare-upload), file-name sanitising, and the multicast announce handler.
// Pure in-process cases, so every case must finish inside 50 ms. Known bugs are skipped reproducers at the bottom.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const P = require('../../src/protocol');
const { sanitizeFileName, uniquePath } = require('../../src/safe-name');
const H = require('./fuzz-helper');
const bug = H.bugTest(test);

const FP = 'a'.repeat(64);
const INFO = { alias: 'Laptop', version: '2.0', deviceModel: 'Win', deviceType: 'desktop', fingerprint: FP, port: 53317, protocol: 'https', download: false };
const sha = '0123456789abcdef'.repeat(4);
const PREPARE = { info: INFO, files: { f1: { id: 'f1', fileName: 'a.txt', size: 3, fileType: 'text/plain', sha256: sha }, f2: { id: 'f2', fileName: 'b/c.png', size: 0, fileType: 'image/png' } } };
const WIN_DEVICE = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/i;

// Names with a known sanitizer bug are filtered out of the property loop (see the skipped reproducers).
const knownNameBug = (out) => WIN_DEVICE.test(out.split('.')[0]) && out.includes('.') || /[\ud800-\udbff]$|^[\udc00-\udfff]/.test(out) || /[\s.]$/.test(out);

test('fuzz parseInfo: never throws, output bounded and well-formed', async () => {
  await H.fuzz('parseInfo', (rng) => {
    const input = H.mutateJson(rng, INFO);
    const r = H.typedOutcome(() => P.parseInfo(input), () => H.brief(input));
    assert.ok(r.ok, 'parseInfo must return null for bad input, not throw');
    const o = r.value;
    if (o === null) return;
    assert.ok(o.alias.length > 0 && o.alias.length <= 64 && o.fingerprint.length > 0 && o.fingerprint.length <= 128, H.brief(input));
    assert.ok(o.port === null || (Number.isInteger(o.port) && o.port > 0 && o.port < 65536), 'port ' + H.brief(input));
    assert.ok(P.DEVICE_TYPES.includes(o.deviceType) && (o.protocol === 'http' || o.protocol === 'https'));
    assert.equal(({}).polluted, undefined, 'prototype polluted');
  });
});

test('fuzz parsePrepareUpload: null or a fully validated, bounded result', async () => {
  await H.fuzz('parsePrepare', (rng) => {
    const input = rng.bool(0.1) ? H.mutateJson(rng, [PREPARE]) : H.mutateJson(rng, PREPARE);
    const r = H.typedOutcome(() => P.parsePrepareUpload(input, { maxFiles: 50 }), () => H.brief(input));
    assert.ok(r.ok);
    if (r.value === null) return;
    const { info, files } = r.value;
    assert.ok(info.alias && files.length > 0 && files.length <= 50);
    assert.equal(new Set(files.map((f) => f.id)).size, files.length, 'duplicate file ids accepted');
    for (const f of files) {
      assert.ok(Number.isInteger(f.size) && f.size >= 0, 'size ' + H.brief(input));
      assert.ok(f.fileName.length > 0 && f.fileName.length <= 1024 && f.id.length <= 128);
      assert.ok(f.sha256 === null || /^[0-9a-f]{64}$/.test(f.sha256));
    }
    assert.equal(({}).polluted, undefined);
  });
});

test('fuzz parsePrepareUpload: many-file and huge-name bodies are rejected or bounded, fast', async () => {
  await H.fuzz('parsePrepare-big', (rng) => {
    const files = {};
    const n = rng.pick([0, 1, 49, 50, 51, 1000, 5000]);
    for (let i = 0; i < n; i++) files['k' + i] = { id: rng.bool(0.5) ? 'same' : 'k' + i, fileName: 'x'.repeat(rng.pick([1, 1024, 1025, 100000])), size: rng.pick([0, 1, 2 ** 53 - 1]), fileType: 't' };
    const r = P.parsePrepareUpload({ info: INFO, files }, { maxFiles: 50 });
    if (n === 0 || n > 50) assert.equal(r, null, 'must reject ' + n + ' files');
  }, { minCases: 30 });
});

test('fuzz sanitizeFileName: always a single safe name', async () => {
  await H.fuzz('sanitize', (rng) => {
    const seeds = ['report.pdf', 'a/b/../c.txt', 'C:\\Users\\x\\y.exe', 'CON', 'nul.txt', '..\\..\\evil.dll', ' .hidden. ', 'a.b.c.d.e', 'r\u00e9sum\u00e9.docx', 'x'.repeat(250) + '.txt'];
    let input = rng.pick(seeds);
    if (rng.bool(0.15)) input = rng.bool() ? null : rng.pick([undefined, 5, {}, [], 'a'.repeat(100000)]);
    else input = H.mutateText(rng, input);
    const r = H.typedOutcome(() => sanitizeFileName(input), () => H.brief(input));
    assert.ok(r.ok, 'sanitizeFileName must not throw for ' + H.brief(input));
    const out = r.value;
    assert.equal(typeof out, 'string');
    assert.ok(out.length > 0 && out.length <= 180 + 0, 'length ' + out.length);
    assert.ok(!/[\\/]/.test(out) && !/[\u0000-\u001f\u007f<>:"|?*]/.test(out), 'unsafe char in ' + JSON.stringify(out));
    assert.ok(out !== '.' && out !== '..' && !out.startsWith('.') || out.startsWith('_'), 'dot name ' + JSON.stringify(out));
    if (knownNameBug(out)) return; // skipped reproducers below
    assert.ok(!WIN_DEVICE.test(out.split('.')[0]), 'device name ' + JSON.stringify(out));
    assert.equal(sanitizeFileName(out), out, 'not idempotent for ' + JSON.stringify(out));
  });
});

test('fuzz uniquePath: result stays directly inside the save folder and never overwrites', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fz-up-'));
  try {
    await H.fuzz('uniquePath', (rng) => {
      const name = H.mutateText(rng, rng.pick(['a.txt', '../x.txt', '..\\..\\y', 'dir/z.bin', 'CON', 'q']));
      const p = uniquePath(dir, name);
      assert.equal(path.dirname(p), path.resolve(dir), 'escaped: ' + p + ' for ' + H.brief(name));
      assert.ok(!fs.existsSync(p), 'would overwrite ' + p);
      if (rng.bool(0.3) && fs.readdirSync(dir).length < 20) fs.writeFileSync(p, 'x'); // make the next collision likely, but keep the folder small
    }, { minCases: 80 });
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// ---------- multicast announce: UDP handler driven through a stubbed dgram (no sockets) ----------
test('fuzz multicast announce handler: garbage datagrams never crash, only valid peers surface', async () => {
  const dgram = require('node:dgram');
  const realCreate = dgram.createSocket;
  const client = require('../../src/client');
  const realRegister = client.register;
  let sock = null;
  dgram.createSocket = () => { sock = new EventEmitter(); sock.bind = (_p, cb) => cb && cb(); sock.addMembership = () => {}; sock.close = () => {}; sock.send = (_b, _p, _a, cb) => cb && cb(); sock.setMulticastInterface = sock.setMulticastTTL = sock.setMulticastLoopback = () => {}; return sock; };
  let registerCalls = 0;
  client.register = async () => { registerCalls++; return null; }; // no network from the test
  const peers = [];
  const own = { alias: 'Me', fingerprint: 'b'.repeat(64), port: 53317, version: '2.0' };
  try {
    delete require.cache[require.resolve('../../src/discovery')];
    const { createDiscovery } = require('../../src/discovery');
    const d = createDiscovery({ getInfo: () => own, identity: {}, targets: [], multicastPort: 0, onPeer: (p) => peers.push(p), onError: () => {} });
    assert.equal(await d.start(), true);
    const valid = { ...INFO, announce: true };
    await H.fuzz('announce', (rng) => {
      let msg;
      switch (rng.int(5)) {
        case 0: msg = H.mutateBuffer(rng, Buffer.from(JSON.stringify(valid))); break;
        case 1: msg = Buffer.from(JSON.stringify(H.mutateJson(rng, valid))); break;
        case 2: msg = rng.bytes(rng.range(0, 2000)); break;
        case 3: msg = Buffer.from('[' .repeat(rng.range(1, 30000))); break;
        default: msg = Buffer.from(H.mutateText(rng, JSON.stringify(valid)));
      }
      const before = peers.length;
      sock.emit('message', msg, { address: '192.168.1.' + rng.int(255), port: rng.int(65536), family: 'IPv4', size: msg.length });
      for (const p of peers.slice(before)) {
        assert.ok(p.alias.length <= 64 && p.fingerprint !== own.fingerprint && Number.isInteger(p.port) && p.port > 0 && p.port < 65536, 'bad peer ' + H.brief(p));
        assert.match(p.address, /^192\.168\.1\.\d+$/, 'peer address must come from the datagram source, not the payload');
      }
    });
    assert.ok(peers.length < 1e6);
  } finally { dgram.createSocket = realCreate; client.register = realRegister; delete require.cache[require.resolve('../../src/discovery')]; }
});

// ---------- known bugs (minimal reproducers, skipped until the product code is fixed) ----------
bug('BUG nearby/src/safe-name.js:21 sanitizeFileName keeps a Windows device name before the first dot (CON.tar.gz, NUL.txt.bak)', () => {
  for (const n of ['CON.tar.gz', 'nul.txt.bak', 'COM1.a.b']) assert.ok(!WIN_DEVICE.test(sanitizeFileName(n).split('.')[0]), n);
});
bug('BUG nearby/src/safe-name.js:22 length cut can split a surrogate pair (invalid UTF-16 file name)', () => {
  const out = sanitizeFileName('a'.repeat(179) + '\u{1F600}z');
  assert.ok(!/[\ud800-\udbff]$/.test(out), JSON.stringify(out.slice(-3)));
});
bug('BUG nearby/src/safe-name.js:22 length cut can leave a trailing dot or space (stripped by Windows, so two names can collide)', () => {
  const out = sanitizeFileName('a'.repeat(179) + '.' + 'b'.repeat(17));
  assert.ok(!/[\s.]$/.test(out), JSON.stringify(out.slice(-3)));
});
bug('BUG nearby/src/protocol.js:26 parseInfo accepts a boolean/array port via Number() coercion (true -> port 1)', () => {
  assert.equal(P.parseInfo({ ...INFO, port: true }), null);
  assert.equal(P.parseInfo({ ...INFO, port: [80] }), null);
});
