// Built by Hari - MIT License
'use strict';
const net = require('node:net');
const { pairedTrio } = require('../lib/topology');
const { freePort } = require('../lib/harness');
const T0 = Date.UTC(2026, 10, 1, 12, 0, 0);
const listing = (o) => JSON.stringify(Object.keys(o).sort());

module.exports = {
  id: 'S04', title: 'Hub offline: the connected device falls back cleanly, then catches up on reconnect',
  covers: ['hub down', 'hub crash', 'hub hangs', 'offline edits on both sides', 'reconnect merge', 'no partial files'],
  async run(ctx) {
    const hubPort = await freePort();
    const trio = await pairedTrio(ctx, { hubPort });
    let { mac } = trio; const { pc, macId } = trio;
    await mac.rpc('noteWrite', { rel: 'a.md', text: 'a v1\n', mtimeMs: T0 });
    await pc.rpc('syncWith', { peerId: macId });
    const last0 = (await pc.rpc('listPeers'))[0].lastSync;

    // --- hub process dies (pulled plug)
    await mac.kill();
    const t0 = Date.now();
    const down = await pc.try('syncWith', { peerId: macId });
    const ms = Date.now() - t0;
    ctx.check('sync to a dead hub fails fast with a clear connection error (not a hang)', !down.ok && ms < 3000 && /ECONNREFUSED|connect|closed/i.test(down.error.message + (down.error.code || '')), `${ms} ms: ${down.error && (down.error.code || down.error.message)}`);
    ctx.check('the failed sync did not touch lastSync', (await pc.rpc('listPeers'))[0].lastSync === last0);
    // the PC keeps working locally
    await pc.rpc('noteWrite', { rel: 'pc-offline.md', text: 'written while the hub was away\n', mtimeMs: T0 + 5000 * 1000 });
    await pc.rpc('memAdd', { fact: 'Fact written while offline', source: 'owner', date: '2026-11-07' });
    await pc.rpc('noteWrite', { rel: 'a.md', text: 'a v2 from the PC\n', mtimeMs: T0 + 6000 * 1000 });
    const local = await pc.rpc('noteList');
    ctx.check('the PC can still read and write its own notes and memory while the hub is away', !!local['pc-offline.md'] && /offline/.test(await pc.rpc('memRead')));
    ctx.check('no half-written temp files in the PC notes folder', Object.keys(local).every((n) => !/\.tmp$/.test(n)), listing(local));

    // --- hub comes back (same folder, same port) and edited its own copy of a.md meanwhile (before listening)
    mac = await ctx.device('mac-hub', 'mac');
    await mac.rpc('syncInit', { port: hubPort });
    await mac.rpc('noteWrite', { rel: 'a.md', text: 'a v2 from the hub\n', mtimeMs: T0 + 7000 * 1000 });
    await mac.rpc('noteWrite', { rel: 'hub-offline.md', text: 'hub wrote this too\n', mtimeMs: T0 + 7000 * 1000 });
    const stillDown = await pc.try('syncWith', { peerId: macId });
    ctx.check('hub process up but not listening yet: the PC still gets a clean refusal', !stillDown.ok);
    await mac.rpc('syncStart');
    const up = await pc.rpc('syncWith', { peerId: macId });
    ctx.check('first sync after reconnect succeeds', !!up);
    const pcN = await pc.rpc('noteList'); const macN = await mac.rpc('noteList');
    ctx.check('both sides exchanged their offline notes', 'hub-offline.md' in pcN && 'pc-offline.md' in macN);
    ctx.check('note edited on both sides during the outage: one winner plus a conflict copy, nothing lost', pcN['a.md'] === 'a v2 from the hub\n' && Object.values(pcN).includes('a v2 from the PC\n') && up.conflicts === 1, JSON.stringify(up));
    ctx.check('memory written offline reached the hub', /Fact written while offline/.test(await mac.rpc('memRead')));
    ctx.check('lastSync moved forward', (await pc.rpc('listPeers'))[0].lastSync !== last0);
    ctx.check('both devices end with identical notes', listing(pcN) === listing(macN));

    // --- hub that accepts then slams the door
    const slam = net.createServer((s) => s.destroy());
    await new Promise((r) => slam.listen(0, '127.0.0.1', r));
    const t1 = Date.now();
    const r1 = await pc.try('syncWith', { peerId: macId, host: '127.0.0.1', port: slam.address().port });
    ctx.check('hub that accepts and immediately closes: clean failure, quickly', !r1.ok && Date.now() - t1 < 3000, r1.error && r1.error.message);
    slam.close();

    // --- hub that accepts and says nothing (hung process): the client must time out by itself
    const sockets = [];
    const tar = net.createServer((s) => sockets.push(s));
    await new Promise((r) => tar.listen(0, '127.0.0.1', r));
    const t2 = Date.now();
    const r2 = await pc.try('syncWith', { peerId: macId, host: '127.0.0.1', port: tar.address().port }, 30000);
    const waited = Date.now() - t2;
    ctx.check('hung hub: the PC gives up on its own within ~10 s', !r2.ok && waited < 15000, `${waited} ms: ${r2.error && r2.error.message}`);
    ctx.expect('a hung hub is abandoned in under 5 seconds', waited < 5000, {
      kind: 'gap', severity: 'low', title: 'Sync handshake waits a fixed 10 s for a hub that accepts the connection but never answers',
      where: ctx.loc('syncDir', 'index.js', /recvJSON\(10000\)/), detail: 'The PC UI would show "syncing" for 10 s per attempt; there is no shorter first-response timeout or cancel. Not a data risk.' });
    sockets.forEach((s) => s.destroy()); tar.close();
    ctx.check('after all the failures the PC data is intact and a normal sync still works', !!(await pc.rpc('syncWith', { peerId: macId })));
  },
};
