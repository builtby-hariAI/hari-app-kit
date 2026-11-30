// Built by Hari - MIT License
'use strict';
const net = require('node:net');
const path = require('node:path');
const crypto = require('node:crypto');
const { pairedTrio } = require('../lib/topology');
const { raw, bearer, readToken, phone } = require('../lib/http');
const rawpeer = require('../lib/rawpeer');
const { pairViaCode } = require('../lib/harness');

const T0 = Date.UTC(2026, 10, 1, 12, 0, 0);

module.exports = {
  id: 'S07', title: 'A rogue unpaired device is refused everywhere (sync, home brain, PC Manager API, Nearby)',
  covers: ['unknown id', 'garbage bytes', 'bad MAC', 'oversized frame', 'pair without window', 'brain token', 'brain pairing guesses', 'Host/Origin', 'Nearby PIN', 'DoS of pairing / connection slots'],
  async run(ctx) {
    const { mac, pc, macPort, macId } = await pairedTrio(ctx, {});
    await mac.rpc('memAdd', { fact: 'Secret hub fact', source: 'owner', date: '2026-11-01' });
    await mac.rpc('noteWrite', { rel: 'secret.md', text: 'hub secret\n', mtimeMs: T0 });
    const pcId = await pc.rpc('selfId');
    const legitSync = async () => { try { await pc.rpc('syncWith', { peerId: macId }); return true; } catch { return false; } };
    ctx.check('baseline: the paired PC can sync', await legitSync());

    // ---------------- sync: rogue with no key ----------------
    const leak = [];
    const probe = async (label, fn) => { try { return await fn(); } catch (e) { return { threw: e.message }; } finally { void label; } };

    // a. random bytes
    await probe('garbage', async () => { const s = net.connect({ host: '127.0.0.1', port: macPort }); await new Promise((r) => s.once('connect', r)); s.write(crypto.randomBytes(2000)); s.on('data', (d) => leak.push(d)); await new Promise((r) => setTimeout(r, 400)); s.destroy(); });
    // b. unknown device id
    const unknown = await rawpeer.session(macPort, crypto.randomBytes(16).toString('hex'), crypto.randomBytes(32).toString('base64'));
    ctx.check('a hello from an unknown device id gets no answer and the connection is dropped', !!unknown.error, unknown.error);
    // c. real PC id but no key (bad MAC)
    const forged = await rawpeer.session(macPort, pcId, null, { badMac: true });
    let gotData = false;
    if (forged.ch) { try { await forged.ch.send({ t: 'offer', memory: '', manifest: {}, settings: {} }); const r = await forged.ch.recv(1500); gotData = !!r; } catch { gotData = false; } }
    ctx.check('claiming the PC id without its pair key: authentication fails, no data is returned', !gotData);
    // d. oversized frame
    await probe('big frame', async () => { const s = net.connect({ host: '127.0.0.1', port: macPort }); await new Promise((r) => s.once('connect', r)); const h = Buffer.alloc(4); h.writeUInt32BE(0xffffffff); s.write(h); await new Promise((r) => setTimeout(r, 300)); s.destroy(); });
    // e. pair-commit while no pairing window is open
    const conn = await rawpeer.open(macPort);
    await conn.sendJSON({ t: 'pair-commit', c: crypto.randomBytes(32).toString('base64') });
    const noReply = await conn.recvJSON(1000).then(() => 'reply', () => 'dropped');
    conn.close();
    ctx.check('pair-commit with no open pairing window is dropped silently', noReply === 'dropped');
    ctx.check('nothing from the hub leaked to any rogue socket (no bytes back)', leak.length === 0);
    ctx.check('hub is still healthy after garbage, forged and oversized traffic: paired PC syncs', await legitSync());
    ctx.check('hub has not gained a peer from any of it', (await mac.rpc('listPeers')).length === 1);

    // ---------------- sync: rogue burns the pairing window (DoS) ----------------
    const laptop = await ctx.device('laptop', 'pc'); await laptop.rpc('syncInit');
    await mac.rpc('pairOpen', { timeoutMs: 20000 });
    const rogue = await rawpeer.open(macPort);
    await rogue.sendJSON({ t: 'pair-commit', c: crypto.randomBytes(32).toString('base64') });
    await rogue.recvJSON(2000).catch(() => null);
    rogue.close();
    await ctx.sleep(150);
    const legit = await laptop.try('pairWith', { host: '127.0.0.1', port: macPort, timeoutMs: 3000 }, 8000);
    const hubCodeSeen = await mac.once('hub-code', 500).then(() => true, () => false);
    ctx.expect('a stranger who connects first cannot stop the owner from pairing', hubCodeSeen && legit.ok !== false, {
      kind: 'bug', severity: 'low', title: 'Any unpaired device that reaches the sync port can burn the open pairing window, so the owner\'s own pairing then fails',
      where: ctx.loc('syncDir', 'index.js', /one attempt per window/),
      detail: 'handlePair() calls closePairing() as soon as ANY pair-commit arrives, before the 6-digit code is checked. One stray connection (or port scanner) makes the owner re-open pairing; repeatable forever. The code stays safe, it is only a nuisance/DoS. Fix idea: close the window only after a code mismatch, and ignore connections that never complete the commit.' });

    // ---------------- sync: rogue holds all connection slots (DoS) ----------------
    const held = [];
    for (let i = 0; i < 9; i++) { const s = net.connect({ host: '127.0.0.1', port: macPort }); await new Promise((r) => s.once('connect', r)); held.push(s); }
    await ctx.sleep(200);
    const blocked = !(await legitSync());
    ctx.expect('nine silent strangers cannot lock the paired PC out of sync', !blocked, {
      kind: 'bug', severity: 'low', title: 'Eight silent unauthenticated connections lock every paired device out of sync for ~10 s, repeatably',
      where: ctx.loc('syncDir', 'index.js', /if \(active >= 8\)/),
      detail: 'onConnection() counts a connection as active for the whole 10 s first-message timeout and caps ALL clients at 8. A rogue (any device on the tailnet / LAN) holding 8 idle sockets blocks paired devices indefinitely. Per-source caps and a ~2 s pre-auth timeout would fix it.' });
    held.forEach((s) => s.destroy());
    await ctx.sleep(300);
    ctx.check('after the rogue sockets close the PC can sync again', await legitSync());

    // ---------------- home brain ----------------
    const hub = await mac.rpc('brainStart', { modelName: 'mac-mock', delayMs: 0 });
    const ph = phone(hub.port);
    ctx.check('brain: chat without a token is 401', (await raw({ port: hub.port, method: 'POST', path: '/api/chat', body: { messages: [{ role: 'user', content: 'hi' }] } })).status === 401);
    ctx.check('brain: chat with a made-up token is 401', (await ph.chat(crypto.randomBytes(32).toString('base64url'))).status === 401);
    ctx.check('brain: status without a token is 401', (await ph.status()).status === 401);
    ctx.check('brain: pairing when no code was started is refused', (await ph.pair('123456')).status === 403);
    ctx.check('brain: a foreign Host header is refused (421)', (await raw({ port: hub.port, path: '/api/status', headers: { host: 'evil.example' } })).status === 421);
    ctx.check('brain: path traversal on the phone page cannot read files', (await raw({ port: hub.port, path: '/..%2f..%2f..%2fpackage.json' })).status === 404);
    const { code } = await mac.rpc('brainPairing');
    for (let i = 0; i < 5; i++) await ph.pair(code === '000000' ? '111111' : '000000');
    const burnt = await ph.pair(code);
    ctx.expect('five wrong guesses by a stranger do not invalidate the owner\'s pairing code', burnt.status === 200, {
      kind: 'bug', severity: 'low', title: 'Home brain: five wrong guesses by anyone burn the owner\'s current 6-digit code (pairing DoS)',
      where: ctx.loc('brainDir', 'index.js', /pairing\.tries >= 5/),
      detail: 'tryPair() sets pairing = null after 5 bad attempts from any source, so a stranger on the tailnet/LAN can keep the owner from ever pairing a phone. The attempt counter is global rather than per source.' });
    const { code: code2 } = await mac.rpc('brainPairing');
    const okAfter = await ph.pair(code2);
    ctx.check('a fresh code still pairs the real owner device', okAfter.status === 200 || okAfter.status === 429, String(okAfter.status));

    // ---------------- PC Manager local API ----------------
    const disc = path.join(pc.dir, 'disc');
    const pcm = await pc.rpc('pcmStart', { discoveryFolder: disc });
    ctx.check('PC Manager API: no token 401', (await raw({ port: pcm.port, path: '/v1/game_mode' })).status === 401);
    ctx.check('PC Manager API: a brain device token is not a PC Manager token (401)', (await raw({ port: pcm.port, path: '/v1/game_mode', headers: bearer(okAfter.json ? okAfter.json.token : 'x'.repeat(64)) })).status === 401);
    const t = readToken(pcm.tokenPath);
    ctx.check('PC Manager API: valid token works (control)', (await raw({ port: pcm.port, path: '/v1/game_mode', headers: bearer(t) })).status === 200);

    // ---------------- Nearby ----------------
    const rogueN = await ctx.device('rogue', 'pc');
    const macN = await mac.rpc('nearbyStart', { pin: '482915' });
    await rogueN.rpc('nearbyStart', {});
    const f = [{ name: 'evil.txt', b64: Buffer.from('payload').toString('base64') }];
    const noPin = await rogueN.rpc('nearbySend', { host: '127.0.0.1', port: macN.port, files: f });
    ctx.check('Nearby: a stranger with no PIN is refused', noPin.ok === false && noPin.code === 'pin_required_or_invalid', JSON.stringify(noPin));
    for (let i = 0; i < 6; i++) await rogueN.rpc('nearbySend', { host: '127.0.0.1', port: macN.port, files: f, pin: String(100000 + i) });
    const locked = await rogueN.rpc('nearbySend', { host: '127.0.0.1', port: macN.port, files: f, pin: '482915' });
    ctx.check('Nearby: guessing is throttled (even the right PIN is refused after 5 wrong guesses from the same address)', locked.ok === false, JSON.stringify(locked));
    ctx.check('Nearby: nothing was written to the hub Downloads', Object.keys((await mac.rpc('nearbyInbox')).files).length === 0);
    void pairViaCode;
  },
};
