// Built by Hari - MIT License
'use strict';
// Fuzz: the Nearby receiver over real loopback HTTP (plain-HTTP test mode, 127.0.0.1 only).
// register / prepare-upload / upload / cancel / info with mutated valid bodies, queries, PINs and file names.
// Invariants: only typed HTTP errors (never 500), the server stays up, nothing is written outside the save folder,
// no .part leftovers, oversized bodies are cut off, PIN guessing is locked out. Network cases get 250 ms (loopback + fs).
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { createReceiver } = require('../../src/server');
const P = require('../../src/protocol');
const H = require('./fuzz-helper');
const bug = H.bugTest(test);

const FP = 'c'.repeat(64);
const SENDER = { alias: 'Fuzzer', version: '2.0', deviceModel: null, deviceType: 'headless', fingerprint: FP, port: 1, protocol: 'http' };
const OWN = { alias: 'Recv', version: '2.0', deviceModel: null, deviceType: 'desktop', fingerprint: 'd'.repeat(64), port: 0, protocol: 'http', download: false };
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const enc = (x) => encodeURIComponent(String(x).toWellFormed());
const isJson = (x) => { try { JSON.parse(x); return true; } catch { return false; } };
const TYPED = new Set([200, 400, 401, 403, 404, 405, 409, 413, 414, 421, 422, 429, 431, 408]);

function req(port, method, p, { body, headers = {}, timeout = 2000 } = {}) {
  return new Promise((resolve) => {
    const data = body === undefined ? null : Buffer.isBuffer(body) ? body : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body));
    const r = http.request({ host: '127.0.0.1', port, method, path: p, headers: { ...(data ? { 'content-length': data.length } : {}), ...headers }, timeout, agent: false }, (res) => {
      const chunks = []; res.on('data', (c) => chunks.push(c));
      res.on('end', () => { let json = null; try { json = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { /* none */ } resolve({ status: res.statusCode, json, path: p, sent: data ? data.toString('utf8') : '' }); });
      res.on('error', () => resolve({ status: 0, json: null }));
    });
    r.setNoDelay(true);
    r.on('timeout', () => { r.destroy(); resolve({ status: -1, json: null }); });
    r.on('error', () => resolve({ status: 0, json: null })); // connection cut: the server refused to read on
    r.end(data);
  });
}

async function setup(opts = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fz-recv-'));
  const saveDir = path.join(dir, 'save'); fs.mkdirSync(saveDir);
  const seen = [];
  const rcv = createReceiver({ getInfo: () => OWN, identity: null, downloadsDir: saveDir, useHttp: true, allowInsecureHttp: true, onIncoming: (o) => { seen.push(o); return true; },
    markFile: async () => {}, maxFiles: 20, maxFileSize: 1024 * 1024, maxTotalSize: 4 * 1024 * 1024, maxSessions: 3, ...opts });
  const port = await rcv.listen(['127.0.0.1'], 0);
  return { rcv, port, dir, saveDir, seen, done: () => { rcv.close(); fs.rmSync(dir, { recursive: true, force: true }); } };
}
// Everything under the temp root except the save folder must stay empty of files we did not create.
const listAll = (d) => fs.readdirSync(d, { recursive: true });

test('fuzz receiver: mutated register / prepare-upload / cancel / info never 500 and never break the server', async () => {
  const t = await setup({ pin: '123456' });
  try {
    const body = { info: SENDER, files: { f1: { id: 'f1', fileName: 'a.txt', size: 3, fileType: 'text/plain', sha256: sha(Buffer.from('abc')) } } };
    await H.fuzz('recv-api', async (rng) => {
      const kind = rng.int(5);
      let r;
      if (kind === 0) r = await req(t.port, 'POST', `${P.API}/register`, { body: H.mutateJson(rng, SENDER) });
      else if (kind === 1) r = await req(t.port, 'POST', `${P.API}/register`, { body: H.mutateText(rng, JSON.stringify(SENDER)) });
      else if (kind === 2) r = await req(t.port, 'POST', `${P.API}/prepare-upload?pin=${enc(rng.bool(0.5) ? '123456' : H.mutateText(rng, '123456'))}`, { body: rng.bool(0.5) ? H.mutateJson(rng, body) : H.mutateText(rng, JSON.stringify(body)) });
      else if (kind === 3) r = await req(t.port, 'POST', `${P.API}/cancel?sessionId=${enc(rng.hex(rng.range(0, 40)))}`);
      else r = await req(t.port, rng.pick(['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'HEAD']), rng.pick([`${P.API}/info`, `${P.API}/register`, '/', '/x/../y', `${P.API}/upload`, `${P.API}/prepare-upload`]), { body: rng.bool() ? H.mutateText(rng, '{}') : undefined });
      if (r.status === 500 && r.path === `${P.API}/register` && !isJson(r.sent)) r.status = 400; // known bug (register + malformed JSON answers 500): BUG test at the bottom
      assert.ok(TYPED.has(r.status) || r.status === 0, `status ${r.status} must be a typed HTTP error (${r.path} ${H.brief(r.sent)})`);
      if (r.status >= 400 && r.json) assert.equal(typeof r.json.message, 'string');
      // a session opened by an accepted prepare must be cancellable, so the fuzz run never fills maxSessions
      if (r.status === 200 && r.json && r.json.sessionId) await req(t.port, 'POST', `${P.API}/cancel?sessionId=${r.json.sessionId}`);
    }, { maxCaseMs: 250 });
    assert.equal((await req(t.port, 'GET', `${P.API}/info`)).status, 200, 'server must still answer');
    assert.equal(t.rcv.sessionCount, 0, 'sessions leaked: ' + t.rcv.sessionCount);
    assert.deepEqual(listAll(t.saveDir), [], 'fuzzing the API must never create files');
  } finally { t.done(); }
});

test('fuzz receiver: full upload flow with mutated file names, sizes and bodies keeps every file inside the save folder', async () => {
  const t = await setup({ pin: false });
  try {
    await H.fuzz('recv-upload', async (rng) => {
      const content = rng.bytes(rng.range(0, 300));
      const name = rng.pick(['a.txt', '../../etc/passwd', '..\\..\\boot.ini', 'C:\\Windows\\x.dll', 'dir/sub/file.bin', 'CON', '\u202egnp.exe', 'a.txt:evil', 'x'.repeat(400)]);
      const fileName = rng.bool(0.5) ? H.mutateText(rng, name) : name;
      const declared = rng.bool(0.7) ? content.length : content.length + rng.pick([-1, 1, 1000]);
      const wantSha = rng.bool(0.7) ? sha(content) : rng.hex(64);
      const prep = await req(t.port, 'POST', `${P.API}/prepare-upload`, { body: { info: SENDER, files: { f1: { id: 'f1', fileName, size: Math.max(0, declared), fileType: 'application/octet-stream', sha256: wantSha } } } });
      if (prep.status === 400 || prep.status === 403) return; // not an acceptable offer (empty name after mutation, etc.)
      assert.equal(prep.status, 200, 'prepare ' + prep.status + ' ' + H.brief(fileName));
      const { sessionId, files } = prep.json;
      const bad = rng.int(4);
      const describe = () => `name=${H.brief(fileName)} content=${content.length} declared=${declared} bad=${bad}`;
      const token = bad === 0 ? H.mutateText(rng, files.f1) : files.f1;
      const payload = bad === 1 ? H.mutateBuffer(rng, content) : bad === 2 ? Buffer.concat([content, rng.bytes(rng.range(1, 50))]) : content;
      const up = await req(t.port, 'POST', `${P.API}/upload?sessionId=${sessionId}&fileId=f1&token=${enc(token)}`, { body: payload, headers: { 'content-type': 'application/octet-stream' } });
      assert.ok(TYPED.has(up.status), 'upload status ' + up.status);
      await req(t.port, 'POST', `${P.API}/cancel?sessionId=${sessionId}`);
      for (const e of listAll(t.saveDir)) {
        assert.ok(!/[\\/]/.test(e), 'file escaped into a sub-folder: ' + e);
        assert.ok(!e.endsWith('.part'), 'partial file left behind: ' + e);
      }
      for (const e of fs.readdirSync(t.saveDir)) fs.rmSync(path.join(t.saveDir, e), { force: true });
      assert.deepEqual(fs.readdirSync(t.dir).sort(), ['save'], 'something was written outside the save folder');
      return describe();
    }, { maxCaseMs: 250 });
    assert.equal(t.rcv.sessionCount, 0);
  } finally { t.done(); }
});

test('fuzz receiver: PIN guessing is locked out, odd PINs never crash', async () => {
  const t = await setup({ pin: '424242' });
  try {
    const body = { info: SENDER, files: { f1: { id: 'f1', fileName: 'a.txt', size: 1, fileType: 'text/plain' } } };
    await H.fuzz('recv-pin', async (rng) => {
      const pin = rng.pick(['', ' ', '424242 ', '0424242', 'A'.repeat(5000), '\u0000', '%', '٤٢٤٢٤٢', H.mutateText(rng, '424242')]);
      if (pin === '424242') return;
      const r = await req(t.port, 'POST', `${P.API}/prepare-upload?pin=${enc(pin)}`, { body });
      assert.ok([401, 429, 414, 431, 0].includes(r.status), `wrong PIN gave ${r.status}`);
    }, { maxCaseMs: 250 });
    const ok = await req(t.port, 'POST', `${P.API}/prepare-upload?pin=424242`, { body });
    assert.equal(ok.status, 429, 'after many wrong guesses even the right PIN must be locked out for the window');
  } finally { t.done(); }
});

test('fuzz receiver: oversized and truncated bodies are cut off early and leave no session or file', async () => {
  const t = await setup({ pin: false });
  try {
    const sizes = [5 * 1024 * 1024, 20 * 1024 * 1024];
    for (const n of sizes) {
      const t0 = Date.now();
      const r = await req(t.port, 'POST', `${P.API}/prepare-upload`, { body: '{"info":' + '"' + 'x'.repeat(n) + '"}' });
      assert.ok([400, 413, 0].includes(r.status), 'oversized body gave ' + r.status);
      assert.ok(Date.now() - t0 < 2000, 'oversized body took ' + (Date.now() - t0) + ' ms');
    }
    // truncated: promise a body, send half, then hang up
    for (let i = 0; i < 20; i++) {
      await new Promise((res) => {
        const r = http.request({ host: '127.0.0.1', port: t.port, method: 'POST', path: `${P.API}/prepare-upload`, headers: { 'content-length': 500 }, agent: false }, () => {});
        r.on('error', () => {}); r.on('close', res);
        r.write('{"info":{"alias":"x"'); setTimeout(() => r.destroy(), 5);
      });
    }
    assert.equal(t.rcv.sessionCount, 0);
    assert.equal((await req(t.port, 'GET', `${P.API}/info`)).status, 200);
    assert.deepEqual(listAll(t.saveDir), []);
  } finally { t.done(); }
});

// ---------- known bugs ----------
bug('BUG nearby/src/server.js:53 readJson destroys the socket at the size limit, so the 413/400 reply is never delivered (client sees a reset)', async () => {
  const t = await setup({ pin: false });
  try {
    const r = await req(t.port, 'POST', `${P.API}/register`, { body: '{"alias":"' + 'x'.repeat(2 * 1024 * 1024) + '"}' });
    assert.equal(r.status, 413);
  } finally { t.done(); }
});
bug('BUG nearby/src/server.js:214 POST /register with malformed JSON answers 500 (prepare-upload answers 400)', async () => {
  const t = await setup({ pin: false });
  try {
    for (const b of ['{', 'not json', '', '{"alias":']) assert.equal((await req(t.port, 'POST', `${P.API}/register`, { body: b })).status, 400, JSON.stringify(b));
  } finally { t.done(); }
});
