// Built by Hari - MIT License
'use strict';
// A hand-driven sync peer built on the product's own crypto.js (SRC.syncDir/crypto.js), so rogue / compromised devices can
// speak the real wire protocol and then do things the product client never would.
const net = require('node:net');
const crypto = require('node:crypto');
const path = require('node:path');
const { SRC } = require('./sources');

const C = () => require(path.join(SRC.syncDir, 'crypto.js'));
const b64 = (b) => b.toString('base64');
const unb64 = (s) => Buffer.from(String(s), 'base64');

async function open(port) {
  const sock = net.connect({ host: '127.0.0.1', port });
  sock.setNoDelay(true);
  await new Promise((res, rej) => { sock.once('connect', res); sock.once('error', rej); });
  return new (C().Conn)(sock);
}

// Full authenticated session as `id` holding `pairKey`. Returns {ch, conn} or {error}.
async function session(port, id, pairKey, { badMac = false } = {}) {
  const c = C(); const conn = await open(port);
  try {
    const eph = c.newEphemeral(); const nI = crypto.randomBytes(16);
    await conn.sendJSON({ t: 'hello', id, eph: b64(eph.pub), n: b64(nI) });
    const r = await conn.recvJSON(3000);
    if (r.t !== 'hello-r') return { error: 'bad hello-r', conn };
    const ephR = unb64(r.eph); const nR = unb64(r.n);
    const T = Buffer.concat([Buffer.from(id, 'hex'), eph.pub, nI, ephR, nR]);
    const key = badMac ? crypto.randomBytes(32) : unb64(pairKey);
    await conn.sendJSON({ t: 'auth', mac: b64(c.hmac(key, 'I', T)) });
    const keys = c.sessionKeys(c.dh(eph.privateKey, ephR), key, Buffer.concat([Buffer.from('sync'), T]));
    return { ch: new c.SecureChannel(conn, keys.i2r, keys.r2i), conn };
  } catch (e) { conn.close(); return { error: e.message }; }
}

module.exports = { open, session, b64, unb64, C };
