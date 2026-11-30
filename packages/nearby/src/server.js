// Built by Hari - MIT License
'use strict';
// Receiver: HTTPS (self-signed) server speaking LocalSend v2 prepare-upload / upload / cancel / register / info.
// One transfer session at a time. Nothing is saved until the onIncoming hook accepts.
const https = require('node:https');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { Transform } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const P = require('./protocol');
const { uniquePath, sanitizeFileName } = require('./safe-name');

const MB = 1024 * 1024;
const normIp = (a) => String(a || '').replace(/^::ffff:/, '');
const safeEq = (a, b) => {
  const x = crypto.createHash('sha256').update(String(a)).digest();
  const y = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(x, y);
};

function createReceiver(opts) {
  const {
    getInfo, identity, downloadsDir, pin = null,
    maxFileSize = 4096 * MB, maxTotalSize = 16384 * MB, maxFiles = 500,
    promptTimeoutMs = 60000, sessionIdleMs = 5 * 60000,
    onIncoming, onProgress = () => {}, onReceived = () => {}, onPeerSeen = () => {}, onEvent = () => {},
    useHttp = false, // tests only: plain HTTP
  } = opts;
  const servers = [];
  let session = null; // the single active session
  const pinFails = new Map(); // ip -> { n, until }

  const resolveDir = () => path.resolve(typeof downloadsDir === 'function' ? downloadsDir() : downloadsDir);

  function reply(res, code, body) {
    const data = body === undefined ? null : Buffer.from(JSON.stringify(body));
    res.writeHead(code, data ? { 'content-type': 'application/json', 'content-length': data.length } : { 'content-length': 0 });
    res.end(data);
  }

  function readJson(req, limit = 4 * MB) {
    return new Promise((resolve, reject) => {
      const chunks = []; let n = 0;
      req.on('data', (c) => { n += c.length; if (n > limit) { reject(new Error('too_big')); req.destroy(); } else chunks.push(c); });
      req.on('end', () => { try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch (e) { reject(e); } });
      req.on('error', reject);
    });
  }

  function dropSession(s, reason) {
    if (!s || s.closed) return;
    s.closed = true;
    clearTimeout(s.timer);
    for (const f of s.files.values()) {
      if (f.out) { try { f.out.destroy(); } catch { /* gone */ } }
      if (f.part && f.status !== 'done') { try { fs.unlinkSync(f.part); } catch { /* not created */ } }
    }
    if (session === s) session = null;
    if (reason) onEvent({ type: reason, sessionId: s.id });
  }

  function touch(s) {
    clearTimeout(s.timer);
    s.timer = setTimeout(() => dropSession(s, 'session-timeout'), sessionIdleMs);
    s.timer.unref();
  }

  async function handlePrepare(req, res, url, ip) {
    if (pin) {
      const fail = pinFails.get(ip);
      if (fail && fail.n >= 5 && Date.now() < fail.until) return reply(res, 429, { message: 'Too many requests' });
      const given = url.searchParams.get('pin');
      if (given == null || !safeEq(given, pin)) {
        const f = pinFails.get(ip) && Date.now() < pinFails.get(ip).until ? pinFails.get(ip) : { n: 0 };
        f.n += 1; f.until = Date.now() + 60000; pinFails.set(ip, f);
        return reply(res, 401, { message: given == null ? 'PIN required' : 'Invalid PIN' });
      }
      pinFails.delete(ip);
    }
    let body;
    try { body = await readJson(req); } catch { return reply(res, 400, { message: 'Invalid body' }); }
    const parsed = P.parsePrepareUpload(body, { maxFiles });
    if (!parsed) return reply(res, 400, { message: 'Invalid body' });
    if (session) return reply(res, 409, { message: 'Blocked by another session' });
    const total = parsed.files.reduce((a, f) => a + f.size, 0);
    if (parsed.files.some((f) => f.size > maxFileSize) || total > maxTotalSize) return reply(res, 403, { message: 'Rejected: too large' });

    const s = { id: P.randomId(), ip, sender: parsed.info, files: new Map(), closed: false, pending: true, aborted: false };
    session = s; touch(s);
    for (const f of parsed.files) s.files.set(f.id, { ...f, token: P.randomId(), status: 'offered', received: 0 });
    onPeerSeen({ ...parsed.info, address: ip });
    res.on('close', () => { if (s.pending && !res.writableFinished) { s.aborted = true; dropSession(s, 'offer-abandoned'); } });

    let verdict = false;
    if (typeof onIncoming === 'function') {
      const offer = {
        sessionId: s.id,
        from: { alias: parsed.info.alias, deviceModel: parsed.info.deviceModel, deviceType: parsed.info.deviceType, fingerprint: parsed.info.fingerprint, address: ip },
        files: parsed.files.map((f) => ({ id: f.id, name: sanitizeFileName(f.fileName), size: f.size, type: f.fileType })),
        totalSize: total,
      };
      try {
        verdict = await Promise.race([
          Promise.resolve(onIncoming(offer)),
          new Promise((r) => { const t = setTimeout(() => r(false), promptTimeoutMs); t.unref(); }),
        ]);
      } catch { verdict = false; }
    }
    s.pending = false;
    if (s.aborted || s.closed) return;
    let accepted = verdict === true ? [...s.files.keys()] : Array.isArray(verdict) ? verdict.filter((id) => s.files.has(id)) : [];
    if (accepted.length === 0) { dropSession(s, 'declined'); return reply(res, 403, { message: 'Rejected' }); }
    const tokens = {};
    for (const id of s.files.keys()) {
      const f = s.files.get(id);
      if (accepted.includes(id)) { f.status = 'accepted'; tokens[id] = f.token; } else s.files.delete(id);
    }
    touch(s);
    onEvent({ type: 'accepted', sessionId: s.id, files: accepted.length });
    reply(res, 200, { sessionId: s.id, files: tokens });
  }

  async function handleUpload(req, res, url, ip) {
    const q = (k) => url.searchParams.get(k);
    const sessionId = q('sessionId'), fileId = q('fileId'), token = q('token');
    if (!sessionId || !fileId || !token) return reply(res, 400, { message: 'Missing parameters' });
    const s = session;
    const f = s && !s.pending && s.id === sessionId ? s.files.get(fileId) : null;
    if (!s || !f || !safeEq(token, f.token) || s.ip !== ip) return reply(res, 403, { message: 'Invalid token or IP address' });
    if (f.status !== 'accepted') return reply(res, 409, { message: 'Blocked by another session' });
    f.status = 'receiving'; touch(s);

    const dir = resolveDir();
    fs.mkdirSync(dir, { recursive: true });
    f.part = path.join(dir, `.nearby-${s.id.slice(0, 8)}-${crypto.randomBytes(4).toString('hex')}.part`);
    const hash = crypto.createHash('sha256');
    let received = 0; let tooBig = false;
    const meter = new Transform({
      transform(chunk, _enc, cb) {
        received += chunk.length;
        if (received > f.size) { tooBig = true; return cb(new Error('size_exceeded')); }
        hash.update(chunk); f.received = received; touch(s);
        onProgress({ direction: 'receive', sessionId: s.id, fileId: f.id, fileName: sanitizeFileName(f.fileName), bytes: received, total: f.size, peer: s.sender.alias });
        cb(null, chunk);
      },
    });
    f.out = fs.createWriteStream(f.part, { flags: 'wx', mode: 0o600 });
    try {
      await pipeline(req, meter, f.out);
    } catch (e) {
      f.status = 'accepted';
      try { fs.unlinkSync(f.part); } catch { /* none */ }
      if (res.destroyed || res.writableEnded) return;
      return reply(res, s.closed ? 409 : tooBig ? 413 : 500, { message: tooBig ? 'Size exceeded' : 'Unknown error by receiver' });
    }
    if (s.closed) { try { fs.unlinkSync(f.part); } catch { /* none */ } return reply(res, 409, { message: 'Blocked by another session' }); }
    if (received !== f.size) { f.status = 'accepted'; fs.unlinkSync(f.part); return reply(res, 400, { message: 'Size mismatch' }); }
    if (f.sha256 && hash.digest('hex') !== f.sha256) { f.status = 'accepted'; fs.unlinkSync(f.part); return reply(res, 422, { message: 'Checksum mismatch' }); }
    const finalPath = uniquePath(dir, f.fileName);
    fs.renameSync(f.part, finalPath);
    f.status = 'done'; f.finalPath = finalPath; f.out = null;
    reply(res, 200);
    onProgress({ direction: 'receive', sessionId: s.id, fileId: f.id, fileName: path.basename(finalPath), bytes: f.size, total: f.size, peer: s.sender.alias, done: true });
    if ([...s.files.values()].every((x) => x.status === 'done')) {
      const saved = [...s.files.values()].map((x) => x.finalPath);
      const from = s.sender.alias;
      dropSession(s);
      onEvent({ type: 'received', sessionId: s.id, files: saved.length });
      onReceived({ sessionId: s.id, from, files: saved });
    }
  }

  async function route(req, res) {
    const ip = normIp(req.socket.remoteAddress);
    const url = new URL(req.url, 'http://x');
    const p = url.pathname;
    try {
      if (req.method === 'GET' && p === `${P.API}/info`) { const { port, protocol, announce, ...i } = getInfo(); return reply(res, 200, i); }
      if (req.method === 'POST' && p === `${P.API}/register`) {
        const info = P.parseInfo(await readJson(req, MB));
        if (!info) return reply(res, 400, { message: 'Invalid body' });
        if (info.fingerprint !== getInfo().fingerprint) onPeerSeen({ ...info, address: ip });
        onEvent({ type: 'peer-registered', alias: info.alias, address: ip });
        return reply(res, 200, getInfo());
      }
      if (req.method === 'POST' && p === `${P.API}/prepare-upload`) return await handlePrepare(req, res, url, ip);
      if (req.method === 'POST' && p === `${P.API}/upload`) return await handleUpload(req, res, url, ip);
      if (req.method === 'POST' && p === `${P.API}/cancel`) {
        const s = session;
        if (!s || s.id !== url.searchParams.get('sessionId') || s.ip !== ip) return reply(res, 403, { message: 'Invalid session' });
        dropSession(s, 'cancelled');
        return reply(res, 200);
      }
      reply(res, 404, { message: 'Not found' });
    } catch (e) {
      if (!res.headersSent) reply(res, 500, { message: 'Unknown error by receiver' });
    }
  }

  // Listen on each given address (never a wildcard). Resolves with the bound port.
  async function listen(addresses, port) {
    if (!addresses.length) throw new Error('no_bind_address');
    if (addresses.some((a) => a === '0.0.0.0' || a === '::')) throw new Error('wildcard_bind_refused');
    let bound = port;
    for (const addr of addresses) {
      const srv = useHttp ? http.createServer(route) : https.createServer({ key: identity.key, cert: identity.cert, minVersion: 'TLSv1.2' }, route);
      srv.requestTimeout = 0; srv.headersTimeout = 30000;
      await new Promise((resolve, reject) => { srv.once('error', reject); srv.listen(bound, addr, resolve); });
      if (bound === 0) bound = srv.address().port; // reuse the same port on the other addresses
      servers.push(srv);
    }
    return bound;
  }

  function close() {
    if (session) dropSession(session, 'closed');
    for (const s of servers.splice(0)) { s.closeAllConnections && s.closeAllConnections(); s.close(); }
  }

  return { listen, close, get session() { return session; } };
}

module.exports = { createReceiver };
