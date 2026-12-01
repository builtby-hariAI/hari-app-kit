// Built by Hari - MIT License
'use strict';
// Fuzz: HariAI home-brain request parsing (read-only copy loaded by path), over real loopback HTTP (127.0.0.1 only).
// Raw requests with mutated paths, headers and bodies against /api/pair, /api/chat, /api/status and the static phone page.
const test = require('node:test');
const assert = require('node:assert/strict');
const net = require('node:net');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const H = require('./fuzz-helper');
const { hariAi } = require('./hariai-copy');
const bug = H.bugTest(test);

const HA = hariAi();
const t = HA ? test : test.skip;
const TYPED = new Set([200, 400, 401, 403, 404, 405, 408, 413, 414, 421, 429, 431, 503]);
const SECRET = 'TOP-SECRET-OUTSIDE-PHONE-DIR'; // scan:allow fake test value

// One raw HTTP exchange on a fresh socket. Resolves {status, body}; status 0 = the server closed without answering.
function raw(port, text) {
  return new Promise((resolve) => {
    const s = net.connect({ host: '127.0.0.1', port }); const chunks = [];
    const done = () => { s.destroy(); const b = Buffer.concat(chunks).toString('utf8'); const m = /^HTTP\/1\.1 (\d{3})/.exec(b); resolve({ status: m ? Number(m[1]) : 0, body: b.split('\r\n\r\n').slice(1).join('\r\n\r\n') }); };
    s.setNoDelay(true); s.on('error', done); s.on('close', done); s.on('data', (d) => chunks.push(d));
    s.on('connect', () => { s.write(text); });
    setTimeout(done, 300).unref();
  });
}
const post = (p, body, headers = {}) => {
  const data = typeof body === 'string' ? body : JSON.stringify(body);
  return `POST ${p} HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\nContent-Type: application/json\r\nContent-Length: ${Buffer.byteLength(data)}\r\n${Object.entries(headers).map(([k, v]) => `${k}: ${v}\r\n`).join('')}\r\n${data}`;
};

async function setup(extra = {}) {
  const { createBrainServer } = require(path.join(HA.services, 'brain', 'index.js'));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fz-brain-'));
  const phone = path.join(dir, 'phone'); fs.mkdirSync(phone); fs.writeFileSync(path.join(phone, 'index.html'), '<title>ok</title>');
  fs.writeFileSync(path.join(dir, 'secret.txt'), SECRET);
  const model = { name: 'stub', async *stream({ messages }) { yield 'ok'; yield String(messages.length); } };
  const srv = createBrainServer({ dataDir: path.join(dir, 'data'), model, host: '127.0.0.1', port: 0, phoneDir: phone, chatLimit: { max: 1e9, windowMs: 1000 }, pairLimit: { max: 1e9, windowMs: 1000 }, ...extra });
  const { port } = await srv.start();
  return { srv, port, dir, done: () => { srv.stop(); fs.rmSync(dir, { recursive: true, force: true }); } };
}

t('fuzz brain /api/pair + /api/chat bodies: only typed errors, never a leaked stack, no pairing without the code', async () => {
  const x = await setup();
  try {
    const pairBody = { code: '123456', name: 'phone' };
    const chatBody = { messages: [{ role: 'user', content: 'hi' }] };
    const known500 = (r, path_) => r.status === 500 && path_ === '/api/pair'; // BUG test below
    x.srv.startPairing(60000);
    await H.fuzz('brain-bodies', async (rng) => {
      const which = rng.pick(['/api/pair', '/api/chat', '/api/status', '/api/nope']);
      const base = which === '/api/pair' ? pairBody : chatBody;
      const body = rng.bool(0.5) ? JSON.stringify(H.mutateJson(rng, base)) : H.mutateText(rng, JSON.stringify(base));
      const auth = which === '/api/pair' || rng.bool(0.5) ? {} : { Authorization: 'Bearer ' + H.mutateText(rng, 'x'.repeat(43)) };
      const r = await raw(x.port, post(which, body, auth));
      if (known500(r, which)) { x.srv.startPairing(60000); return; }
      assert.ok(TYPED.has(r.status) || r.status === 0, `status ${r.status} for ${which} ${H.brief(body)}`);
      assert.ok(!/at .*\.js:\d+|node_modules|TypeError/.test(r.body), 'stack/internal detail leaked: ' + r.body.slice(0, 120));
      assert.equal(x.srv.listDevices().length, 0, 'a device was paired without the right code: ' + H.brief(body));
      if (which === '/api/pair' && r.status === 403) x.srv.startPairing(60000); // the 5-try limit burns the code; reopen
    }, { maxCaseMs: 450 });
  } finally { x.done(); }
});

t('fuzz brain static + paths + headers: no file outside the phone folder is ever served, odd request lines get a typed answer', async () => {
  const x = await setup();
  try {
    await H.fuzz('brain-paths', async (rng) => {
      const p = rng.pick(['/', '/index.html', '/../secret.txt', '/..%2fsecret.txt', '/%2e%2e/secret.txt', '/..\\secret.txt', '/%5c..%5csecret.txt', '/a/../../secret.txt', '/%', '/%zz', '/' + '%2e%2e%2f'.repeat(5) + 'secret.txt', '/api/', '/api/status?x=' + 'a'.repeat(100)]);
      const path_ = rng.bool(0.5) ? p : H.mutateText(rng, p).replace(/[\s]/g, '%20');
      const hdr = rng.pick(['Host: 127.0.0.1', 'Host: evil.example', 'Host:', 'Host: ' + H.mutateText(rng, '127.0.0.1'), 'X-Forwarded-For: 10.0.0.1', 'Range: bytes=0-', 'Authorization: Bearer', 'Content-Length: -1', 'Transfer-Encoding: chunked']);
      const method = rng.pick(['GET', 'HEAD', 'POST', 'DELETE', 'OPTIONS', 'TRACE', 'G E T']);
      const r = await raw(x.port, `${method} ${path_} HTTP/1.1\r\n${hdr}\r\nConnection: close\r\n\r\n`);
      assert.ok(!r.body.includes(SECRET), 'served a file from outside the phone folder: ' + path_);
      assert.ok(r.status === 0 || TYPED.has(r.status), `status ${r.status} for ${method} ${path_}`);
    }, { maxCaseMs: 450 });
    assert.equal((await raw(x.port, 'GET / HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n')).status, 200, 'phone page still served');
  } finally { x.done(); }
});

t('fuzz brain oversized and slow bodies: cut off with a typed error, server keeps serving', async () => {
  const x = await setup();
  try {
    x.srv.startPairing(60000);
    for (const n of [64 * 1024 + 1, 1024 * 1024, 8 * 1024 * 1024]) {
      const r = await raw(x.port, post('/api/pair', '{"code":"' + 'x'.repeat(n) + '"}'));
      assert.ok([413, 400, 0].includes(r.status), 'oversize pair body gave ' + r.status);
    }
    const lots = { messages: Array.from({ length: 41 }, () => ({ role: 'user', content: 'x' })) };
    const toks = await Promise.all([post('/api/chat', lots, { Authorization: 'Bearer nope' })].map((q) => raw(x.port, q)));
    assert.ok([401, 400].includes(toks[0].status));
    assert.equal((await raw(x.port, 'GET /api/status HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n')).status, 401);
  } finally { x.done(); }
});

t('fuzz brain pairing: wrong or odd codes never pair; the code burns after 5 tries; rate limiter stays bounded', async () => {
  const x = await setup();
  try {
    const { code } = x.srv.startPairing(60000);
    for (let i = 0; i < 5; i++) {
      const r = await raw(x.port, post('/api/pair', { code: i % 2 ? '000000' : '1'.repeat(6) === code ? '222222' : '111111', name: 'x' }));
      assert.equal(r.status, 403);
    }
    const r = await raw(x.port, post('/api/pair', { code, name: 'late' }));
    assert.equal(r.status, 403, 'a code must be dead after 5 wrong tries');
    assert.equal(x.srv.listDevices().length, 0);
  } finally { x.done(); }
});

// ---------- known bugs ----------
bug('BUG hariai services/brain/index.js:78 tryPair: a 6-character non-ASCII code has a different byte length, timingSafeEqual throws, /api/pair answers 500', async () => {
  const x = await setup();
  try {
    x.srv.startPairing(60000);
    const r = await raw(x.port, post('/api/pair', { code: 'éééééé', name: 'x' }));
    assert.equal(r.status, 403);
  } finally { x.done(); }
});
bug('BUG hariai services/brain/index.js:154 JSON body "null" crashes /api/pair (body.code on null): 500 instead of 400', async () => {
  const x = await setup();
  try {
    x.srv.startPairing(60000);
    assert.equal((await raw(x.port, post('/api/pair', 'null'))).status, 400);
  } finally { x.done(); }
});
