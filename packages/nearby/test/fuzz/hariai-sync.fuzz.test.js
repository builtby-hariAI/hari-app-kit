// Built by Hari - MIT License
'use strict';
// Fuzz: HariAI device sync (read-only copy loaded by path): frame reassembly, AEAD channel, the pair/hello handshake over
// real loopback TCP, an authenticated-but-hostile peer, memory/notes/settings merge. Skips when HariAI is not on this machine.
const test = require('node:test');
const assert = require('node:assert/strict');
const net = require('node:net');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { EventEmitter } = require('node:events');
const H = require('./fuzz-helper');
const { hariAi } = require('./hariai-copy');
const bug = H.bugTest(test);

const HA = hariAi();
const t = HA ? test : test.skip;
const load = (rel) => require(path.join(HA.services, rel));

// A socket stand-in: we push bytes in with emit('data'), see what the code writes, and whether it destroyed us.
function fakeSock() {
  const s = new EventEmitter();
  s.written = []; s.destroyed = false;
  s.write = (b, cb) => { s.written.push(Buffer.from(b)); if (cb) cb(); return true; };
  s.destroy = () => { if (!s.destroyed) { s.destroyed = true; setImmediate(() => s.emit('close')); } };
  return s;
}
const frame = (buf) => { const h = Buffer.alloc(4); h.writeUInt32BE(buf.length); return Buffer.concat([h, buf]); };
const nopRejection = (p) => p.catch(() => {});

t('fuzz Conn framing: any chunking reassembles the same frames; oversize and garbage fail typed and fast', async () => {
  const C = load('sync/crypto.js');
  await H.fuzz('conn-chunks', async (rng) => {
    const frames = Array.from({ length: rng.range(1, 6) }, () => rng.bytes(rng.pick([0, 1, 5, 100, 5000])));
    const stream = Buffer.concat(frames.map(frame));
    const sock = fakeSock(); const conn = new C.Conn(sock);
    for (let off = 0; off < stream.length;) { const n = rng.range(1, Math.max(1, Math.min(stream.length - off, rng.pick([1, 3, 17, 4096])))); sock.emit('data', stream.subarray(off, off + n)); off += n; }
    for (const f of frames) assert.deepEqual(await conn.recv(50), f, 'frame mangled by chunking');
    await assert.rejects(() => conn.recv(5), /timeout/);
  }, { maxCaseMs: 250 }); // 1-byte chunks are O(n^2) in Conn (see the BUG test); frames here are small
  await H.fuzz('conn-garbage', async (rng) => {
    const sock = fakeSock(); const conn = new C.Conn(sock);
    const junk = rng.bool(0.5) ? rng.bytes(rng.range(0, 3000)) : Buffer.concat([Buffer.from([0xff, 0xff, 0xff, rng.int(256)]), rng.bytes(rng.range(0, 50))]);
    sock.emit('data', junk);
    const out = await H.typedOutcomeAsync(() => conn.recv(15), () => H.brief(junk));
    if (!out.ok) assert.ok(/frame too large|timeout|closed/.test(out.err.message), out.err.message);
    if (junk.length >= 4 && junk.readUInt32BE(0) > C.MAX_FRAME) assert.ok(sock.destroyed, 'oversized frame header must close the connection');
    conn.close();
  }, { maxCaseMs: 250 });
});

t('fuzz SecureChannel: round trip, and every tampered, truncated, replayed or reordered frame is refused', async () => {
  const C = load('sync/crypto.js');
  const pair = () => { const k1 = crypto.randomBytes(32); const k2 = crypto.randomBytes(32); const stub = { close() {} }; return [new C.SecureChannel(stub, k1, k2), new C.SecureChannel(stub, k2, k1)]; };
  await H.fuzz('securechannel', (rng) => {
    const [tx, rx] = pair();
    const msg = H.mutateJson(rng, { t: 'offer', memory: '- a (source: local, date: 2026-01-01)\n', n: 1, list: ['x', 'y'] });
    const f1 = tx.seal(msg); const f2 = tx.seal({ second: true });
    assert.deepEqual(rx.open(f1), JSON.parse(JSON.stringify(msg)));
    // replay of frame 1, reorder, and every mutation of frame 2 must fail without advancing the counter
    assert.ok(H.typedOutcome(() => rx.open(f1)).ok === false, 'replay accepted');
    const bad = rng.bool(0.3) ? f2.subarray(0, rng.int(f2.length)) : H.mutateBuffer(rng, f2);
    if (!bad.equals(f2)) assert.ok(H.typedOutcome(() => rx.open(bad), () => H.brief(bad)).ok === false, 'tampered frame accepted');
    assert.deepEqual(rx.open(f2), { second: true }, 'a refused frame must not break the stream position');
  });
});

t('fuzz handshake: garbage and mutated first frames over real TCP never crash the listener or leak connections', async () => {
  const { createSyncService } = load('sync/index.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fz-sync-'));
  const mk = (n) => { const d = path.join(dir, n); fs.mkdirSync(path.join(d, 'notes'), { recursive: true }); return { d, notes: path.join(d, 'notes'), mem: path.join(d, 'memory.md') }; };
  const a = mk('A');
  const svc = createSyncService({ dataDir: path.join(a.d, 'data'), deviceName: 'A', memoryPath: a.mem, notesDir: a.notes, host: '127.0.0.1', enabled: true });
  const port = await svc.start();
  const ID = 'ab'.repeat(16);
  const firsts = [
    { t: 'hello', id: ID, eph: crypto.randomBytes(32).toString('base64'), n: crypto.randomBytes(16).toString('base64') },
    { t: 'pair-commit', c: crypto.randomBytes(32).toString('base64') },
    { t: 'auth', mac: 'AAAA' },
  ];
  const send = (bytes) => new Promise((resolve) => {
    const s = net.connect({ host: '127.0.0.1', port });
    let got = 0; const done = () => { s.destroy(); resolve(got); };
    s.setNoDelay(true); s.on('error', done); s.on('close', done); s.on('data', (d) => { got += d.length; });
    s.on('connect', () => { s.write(bytes); s.end(); }); // FIN after the bytes: the server must not wait for more
    setTimeout(done, 400).unref();
  });
  try {
    await H.fuzz('handshake', async (rng) => {
      const base = rng.pick(firsts);
      let bytes;
      switch (rng.int(5)) {
        case 0: bytes = frame(Buffer.from(JSON.stringify(H.mutateJson(rng, base)))); break;
        case 1: bytes = frame(H.mutateBuffer(rng, Buffer.from(JSON.stringify(base)))); break;
        case 2: bytes = rng.bytes(rng.range(0, 400)); break;
        case 3: bytes = Buffer.concat([Buffer.from([0, 0, 0, 200]), Buffer.from(JSON.stringify(base))]); break; // frame shorter than its header says
        default: bytes = Buffer.concat([frame(Buffer.from(JSON.stringify(base))), frame(rng.bytes(rng.range(0, 60)))]);
      }
      await send(bytes);
    }, { maxCaseMs: 450 });
    // the listener still serves a real pairing + sync afterwards (so no leaked slot, no crash)
    const b = mk('B');
    const svcB = createSyncService({ dataDir: path.join(b.d, 'data'), deviceName: 'B', memoryPath: b.mem, notesDir: b.notes, host: '127.0.0.1', enabled: true });
    let setCode; const codeP = new Promise((r) => (setCode = r)); let setInit; const initP = new Promise((r) => (setInit = r));
    svc.openPairing({ onCode: setCode, approve: async () => await initP });
    const res = await svcB.pairWith({ host: '127.0.0.1', port, onCode: setInit, promptCode: async () => await codeP });
    assert.equal(res.name, 'A');
    fs.writeFileSync(path.join(b.notes, 'x.md'), 'hello');
    const sum = await svcB.syncWith(res.id);
    assert.equal(typeof sum.notesUpdated, 'number');
    await svc.stop();
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// ---------- a paired but hostile or buggy peer: valid handshake, then mutated protocol messages ----------
t('fuzz authenticated peer: mutated offer / want / file messages never write outside the notes folder or crash the responder', async () => {
  const C = load('sync/crypto.js');
  const { createSyncService } = load('sync/index.js');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'fz-sync2-'));
  const area = path.join(root, 'area'); fs.mkdirSync(area);
  const notes = path.join(area, 'notes'); fs.mkdirSync(notes);
  const mem = path.join(area, 'memory.md');
  const writes = { theme: undefined }; const state = {};
  const svc = createSyncService({ dataDir: path.join(area, 'data'), deviceName: 'Victim', memoryPath: mem, notesDir: notes, host: '127.0.0.1', enabled: true,
    settings: { allowlist: ['theme', 'apiToken'], get: () => state, apply: (p) => Object.assign(state, p) } });
  const port = await svc.start();
  // pair a raw peer (we play the initiator side of pairing ourselves, so we hold the pair key)
  const selfId = crypto.randomBytes(16).toString('hex');
  const conn0 = await rawConnect(port, C);
  const eph = C.newEphemeral(); const nI = crypto.randomBytes(16);
  let setCode; const codeP = new Promise((r) => (setCode = r));
  svc.openPairing({ onCode: setCode, approve: async () => { return await codeP; } });
  await conn0.sendJSON({ t: 'pair-commit', c: C.sha256(eph.pub, nI).toString('base64') });
  const r = await conn0.recvJSON(2000);
  const ephR = Buffer.from(r.eph, 'base64'); const nR = Buffer.from(r.n, 'base64');
  await conn0.sendJSON({ t: 'pair-i', eph: eph.pub.toString('base64'), n: nI.toString('base64') });
  const T = Buffer.concat([eph.pub, nI, ephR, nR]);
  const secret = C.dh(eph.privateKey, ephR);
  const keys = C.sessionKeys(secret, Buffer.alloc(0), Buffer.concat([Buffer.from('pair'), T]));
  const ch0 = new C.SecureChannel(conn0, keys.i2r, keys.r2i);
  const sas = C.sasFromTranscript(T);
  await ch0.send({ t: 'pair-ok', id: selfId, name: 'Raw' });
  setCode(sas);
  await ch0.recv(2000); conn0.close();
  const pairKey = C.hkdf(secret, T, 'hariai-pairkey');

  async function session() { // authenticated channel to the responder
    const conn = await rawConnect(port, C);
    const e = C.newEphemeral(); const n = crypto.randomBytes(16);
    await conn.sendJSON({ t: 'hello', id: selfId, eph: e.pub.toString('base64'), n: n.toString('base64') });
    const hr = await conn.recvJSON(2000);
    const eR = Buffer.from(hr.eph, 'base64'); const nr = Buffer.from(hr.n, 'base64');
    const TT = Buffer.concat([Buffer.from(selfId, 'hex'), e.pub, n, eR, nr]);
    await conn.sendJSON({ t: 'auth', mac: C.hmac(pairKey, 'I', TT).toString('base64') });
    const k = C.sessionKeys(C.dh(e.privateKey, eR), pairKey, Buffer.concat([Buffer.from('sync'), TT]));
    return { conn, ch: new C.SecureChannel(conn, k.i2r, k.r2i) };
  }
  const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
  const body = Buffer.from('note body');
  const offer = { t: 'offer', memory: '- tea is good (source: owner, date: 2026-01-01)\n', manifest: { 'a.md': { h: sha(body), m: 1700000000000, s: body.length } }, settings: { theme: { value: 'dark', updatedAt: 5 }, apiToken: { value: 'x', updatedAt: 5 } } };
  const want = { t: 'want', paths: ['a.md'] };
  const file = { t: 'file', path: 'a.md', m: 1700000000000, data: body.toString('base64') };
  const end = { t: 'end' };
  try {
    await H.fuzz('hostile-peer', async (rng) => {
      const { conn, ch } = await session();
      try {
        const script = [offer, want, file, end]; // the protocol order; each message may be mutated, dropped or repeated
        for (const m of script) {
          if (rng.bool(0.15)) continue;
          const out = rng.bool(0.5) ? H.mutateJson(rng, m) : m;
          if (rng.bool(0.1)) { await conn.send(rng.bytes(rng.range(0, 200))); break; } // not even a valid AEAD frame
          await ch.send(out);
          if (m === offer) await Promise.race([ch.recv(100).catch(() => null), new Promise((res) => setTimeout(res, 100))]);
        }
      } catch { /* the responder hung up on us: fine */ } finally { conn.close(); }
      for (const n of fs.readdirSync(area)) assert.ok(['data', 'memory.md', 'memory.md.bak', 'notes'].includes(n), 'a file appeared outside the notes/data folders: ' + n);
      assert.ok(!('apiToken' in state), 'a forbidden settings key was applied');
      for (const f of fs.readdirSync(notes, { recursive: true })) assert.ok(!f.includes('..'), f);
      if (fs.existsSync(mem)) assert.ok(fs.statSync(mem).size < 2 * 1024 * 1024, 'memory file grew without bound');
      assert.equal(({}).polluted, undefined);
    }, { maxCaseMs: 450, minCases: 40 });
    await svc.stop();
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
  assert.equal(writes.theme, undefined);
});
async function rawConnect(port, C) {
  const sock = net.connect({ host: '127.0.0.1', port }); sock.setNoDelay(true);
  await new Promise((res, rej) => { sock.once('connect', res); sock.once('error', rej); });
  return new C.Conn(sock);
}

// ---------- merge layers ----------
const MEM = '- Tea is my favourite (source: owner, date: 2026-01-05)\n- Dog is Rex (source: local, date: 2026-02-01)\nplain line\n';
t('fuzz mergeMemory: never throws, deterministic, commutative, idempotent, bounded', async () => {
  const { mergeMemory } = load('sync/memory-merge.js');
  await H.fuzz('merge-memory', (rng) => {
    const a = rng.bool(0.1) ? rng.nasty() : H.mutateText(rng, MEM);
    const b = rng.bool(0.1) ? rng.nasty() : H.mutateText(rng, MEM + '- Cat is Tom (source: claude, date: 2026-03-01)\n');
    const m = H.typedOutcome(() => mergeMemory(a, b), () => H.brief([a, b])).value;
    assert.equal(typeof m, 'string');
    assert.equal(mergeMemory(b, a), m, 'merge must not depend on which side is local: ' + H.brief([a, b]));
    if (!/\r(?!\n)/.test(a + b)) assert.equal(mergeMemory(m, b), m, 'merge must be idempotent: ' + H.brief([a, b])); // lone CR: known bug below
    assert.ok(m.length <= a.length + b.length + 8, 'merged memory grew beyond its inputs');
  });
});

t('fuzz notes-sync: cleanManifest/planWants/applyFile accept only safe, bounded, hash-matching input', async () => {
  const N = load('sync/notes-sync.js'); const notesApi = load('local-api/notes.js');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'fz-notes-'));
  const dir = path.join(root, 'notes'); fs.mkdirSync(dir);
  const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
  const body = Buffer.from('hi');
  const manifest = { 'a.md': { h: sha(body), m: 1700000000000, s: 2 }, 'sub/b.txt': { h: 'f'.repeat(64), m: 5, s: 100 } };
  // Windows-only names (device names, alternate data streams) are a separate known bug: skipped reproducers below
  const winOdd = (p) => /[\u0000-\u001f<>:"|?*]|(^|\/)(con|prn|aux|nul|com[0-9]|lpt[0-9])(\.|\/|$)|[. ](\/|$)/i.test(p);
  try {
    await H.fuzz('notes-sync', (rng) => {
      const m = H.mutateJson(rng, manifest);
      const clean = H.typedOutcome(() => N.cleanManifest(m), () => H.brief(m)).value;
      for (const [p, v] of Object.entries(clean)) {
        assert.ok(notesApi.safeRelPath(p), 'unsafe path survived: ' + p);
        assert.match(String(v.h), /^[0-9a-f]{64}$/); assert.ok(Number.isInteger(v.m) && v.s >= 0 && v.s <= notesApi.MAX_NOTE_BYTES);
      }
      N.planWants({}, clean, {}); N.planWants({ 'a.md': { h: 'e'.repeat(64), m: 1, s: 1 } }, clean, { 'a.md': 'e'.repeat(64) });
      const rel = rng.pick(['a.md', 'sub/b.txt', 'x/y/z.md', '../x.md', '..\\x.md', '/etc/x.md', 'C:/x.md', 'a.md/../../b.md', '.hidden.md', 'a b.md', 'é.md', 'n\0.md']);
      const target = rng.bool(0.5) ? rel : H.mutateText(rng, rel);
      const content = rng.bool(0.8) ? body : H.mutateBuffer(rng, body);
      let hasLocal = rng.bool();
      if (hasLocal && notesApi.safeRelPath(target) && !winOdd(target)) { fs.mkdirSync(path.dirname(path.join(dir, target)), { recursive: true }); fs.writeFileSync(path.join(dir, target), 'old'); } else hasLocal = false;
      const res = H.typedOutcome(() => N.applyFile(dir, target, content, { h: sha(body), m: 1700000000000 }, hasLocal ? { [target]: { h: 'e'.repeat(64), m: 1, s: 1 } } : {}, {}, { local: 'L', remote: 'R' }), () => H.brief(target));
      if (!res.ok && winOdd(target)) return; // known: Windows device / stream names (BUG tests below)
      assert.ok(res.ok, 'applyFile threw ' + (res.err && res.err.message) + ' for ' + H.brief(target));
      assert.ok(['updated', 'conflict', 'rejected'].includes(res.value));
      const outside = fs.readdirSync(root).filter((n) => n !== 'notes');
      assert.deepEqual(outside, [], 'wrote outside the notes folder for ' + H.brief(target));
      fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir);
    }, { maxCaseMs: 100 });
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

t('fuzz settings-sync: only allowlisted, non-secret keys ever pass; no prototype pollution', async () => {
  const S = load('sync/settings-sync.js');
  const allow = ['theme', 'accent', 'apiToken', 'logLevel', 'locale', '__proto__'];
  await H.fuzz('settings-sync', (rng) => {
    const remote = H.mutateJson(rng, { theme: { value: 'dark', updatedAt: 5 }, accent: { value: '#fff', updatedAt: 6 }, apiToken: { value: 'x', updatedAt: 9 }, logLevel: { value: 'd', updatedAt: 1 } });
    if (typeof remote === 'string' && remote.length > 5000) return; // known bug: a string is walked char by char (BUG test below)
    const patch = H.typedOutcome(() => S.mergeSettings({ theme: { value: 'light', updatedAt: 3 } }, remote, allow), () => H.brief(remote)).value;
    for (const [k, v] of Object.entries(patch)) {
      assert.ok(['theme', 'accent', 'locale'].includes(k), 'key passed the filter: ' + k);
      assert.ok(Number.isFinite(v.updatedAt));
    }
    assert.equal(({}).polluted, undefined);
  });
});

// ---------- known bugs ----------
bug('BUG hariai services/sync/crypto.js:92 Conn queue is unbounded: a peer can pile up frames nobody reads', () => {
  const C = load('sync/crypto.js');
  const sock = fakeSock(); const conn = new C.Conn(sock);
  const one = frame(Buffer.alloc(16));
  for (let i = 0; i < 20000; i++) sock.emit('data', one);
  assert.ok(conn.queue.length <= 1024, 'queued ' + conn.queue.length + ' unread frames (and the socket is never paused)');
});
bug('BUG hariai services/local-api/notes.js:11-17 safeRelPath allows Windows device names, ":" (alternate data streams), control chars and <>"|?* in a synced note path', () => {
  const notesApi = load('local-api/notes.js');
  for (const p of ['con.md', 'dir/aux.txt', 'nul.md', 'a.md:stream.txt', 'x.md:y.md', 'a.md', 'a<b>.md', 'dir./x.md']) assert.equal(notesApi.safeRelPath(p), null, p);
});
bug('BUG hariai services/sync/memory-merge.js:25 merge is not idempotent when memory text ends in a lone CR (the CR is eaten by the next parse)', () => {
  const { mergeMemory } = load('sync/memory-merge.js');
  const a = '- Tea (source: owner, date: 2026-01-01)\n'; const b = 'note\r';
  const m = mergeMemory(a, b);
  assert.equal(mergeMemory(m, b), m);
});
bug('BUG hariai services/sync/notes-sync.js:74 applyFile throws an untyped TypeError when the local note vanished between manifest and apply', () => {
  const N = load('sync/notes-sync.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fz-n2-'));
  try {
    const body = Buffer.from('hi'); const h = crypto.createHash('sha256').update(body).digest('hex');
    const r = H.typedOutcome(() => N.applyFile(dir, 'a.md', body, { h, m: 5 }, { 'a.md': { h: 'e'.repeat(64), m: 1, s: 1 } }, {}, { local: 'L', remote: 'R' }));
    assert.ok(r.ok);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
bug('BUG hariai services/sync/crypto.js:79-87 Conn re-concatenates its whole buffer on every data event (quadratic): 50k one-byte chunks of a big frame burn ~2 s of CPU', () => {
  const C = load('sync/crypto.js');
  const sock = fakeSock(); const conn = new C.Conn(sock);
  const h = Buffer.alloc(4); h.writeUInt32BE(C.MAX_FRAME - 1); sock.emit('data', h);
  const t0 = Date.now();
  for (let i = 0; i < 50000; i++) sock.emit('data', Buffer.from([1]));
  assert.ok(Date.now() - t0 < 300, `took ${Date.now() - t0} ms`);
  conn.close();
});
bug('BUG hariai services/sync/notes-sync.js:26 cleanManifest accepts non-string hash and non-number size via coercion (h: [["ab..."]], s: "5")', () => {
  const N = load('sync/notes-sync.js');
  const out = N.cleanManifest({ 'a.md': { h: [['f'.repeat(64)]], m: 1, s: 5 }, 'b.md': { h: 'f'.repeat(64), m: 1, s: '5' } });
  assert.deepEqual(out, {});
});
bug('BUG hariai services/sync/settings-sync.js:15 filterOut walks a string "settings" value char by char (Object.entries on a string): 200k chars take ~100 ms, a 4 MB frame several seconds', () => {
  const S = load('sync/settings-sync.js');
  const t0 = Date.now();
  assert.deepEqual(S.filterOut('x'.repeat(200000), ['theme']), {});
  assert.ok(Date.now() - t0 < 50, 'took ' + (Date.now() - t0) + ' ms');
});
