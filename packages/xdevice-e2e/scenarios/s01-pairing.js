// Built by Hari - MIT License
'use strict';
const { pairViaCode, freePort } = require('../lib/harness');

module.exports = {
  id: 'S01', title: 'Pair hub and connected devices with the 6-digit code',
  covers: ['pairing', 'wrong code', 'one attempt per window', 'unpair', 'persistence across restart'],
  async run(ctx) {
    const mac = await ctx.device('mac-hub', 'mac');
    const pc = await ctx.device('pc', 'pc');
    const laptop = await ctx.device('laptop', 'pc');
    const port = await freePort();
    await mac.rpc('syncInit', { port, role: 'hub' }); await pc.rpc('syncInit'); await laptop.rpc('syncInit');
    const { port: p } = await mac.rpc('syncStart');
    ctx.check('hub listens on the port we chose (loopback)', p === port);

    // 1. happy path: both devices show 6 digits, both people read the other's digits
    const ok = await pairViaCode(mac, pc, { hubPort: p });
    ctx.check('PC pairs with the Mac hub', ok.ok, ok.error);
    ctx.check('both sides display the same-shaped 6-digit codes', /^\d{6}$/.test(ok.codes.hub) && /^\d{6}$/.test(ok.codes.conn));
    const hubPeers = await mac.rpc('listPeers'); const pcPeers = await pc.rpc('listPeers');
    ctx.check('hub lists the PC and the PC lists the hub', hubPeers.length === 1 && pcPeers.length === 1 && hubPeers[0].name === 'pc' && pcPeers[0].name === 'mac-hub');
    ctx.check('roles come from local records: the first device is the hub, the one that joined is a satellite', (await mac.rpc('syncRole')) === 'hub' && (await pc.rpc('syncRole')) === 'satellite');
    const recHub = await mac.rpc('peerRecord', { id: await pc.rpc('selfId') }); const recPc = await pc.rpc('peerRecord', { id: await mac.rpc('selfId') });
    ctx.check('each side recorded the role of the other device itself (hub records PC as satellite, PC records hub as hub)', recHub.role === 'satellite' && recPc.role === 'hub');
    const pcPeerFile = await pc.rpc('dirSnapshot');
    ctx.check('pair key stored only in the device data folder, never in notes or memory', Object.keys(pcPeerFile).filter((f) => f.startsWith('notes/') || f === 'memory.md').length === 0);

    // 2. wrong digits typed on the connected device -> refused, nothing stored
    const bad = await pairViaCode(mac, laptop, { hubPort: p, typedOnConn: '123456' });
    ctx.check('wrong code typed on the connected device aborts pairing', bad.ok === false && /code mismatch|interception|declined|closed|reset/i.test(bad.error || ''), bad.error);
    ctx.check('no peer stored after a wrong code', (await laptop.rpc('listPeers')).length === 0 && (await mac.rpc('listPeers')).length === 1);

    // 3. wrong digits typed on the hub (a MITM would cause this)
    const bad2 = await pairViaCode(mac, laptop, { hubPort: p, typedOnHub: '654321' });
    ctx.check('wrong code typed on the hub aborts pairing', bad2.ok === false, bad2.error);
    ctx.check('still only one paired peer on the hub', (await mac.rpc('listPeers')).length === 1);

    // 4. connecting while pairing is NOT open is refused
    const closed = await laptop.try('pairWith', { host: '127.0.0.1', port: p, timeoutMs: 3000 });
    ctx.check('pairing attempt with no open pairing window is refused', !closed.ok);

    // 5. laptop pairs properly (third device)
    const ok2 = await pairViaCode(mac, laptop, { hubPort: p });
    ctx.check('laptop pairs after the failed attempts', ok2.ok, ok2.error);
    ctx.check('hub now has two peers', (await mac.rpc('listPeers')).length === 2);

    // 6. persistence: kill the hub abruptly, start it again on the same folder and port; peers + identity survive
    const macIdBefore = await mac.rpc('selfId');
    await mac.kill();
    const mac2 = await ctx.device('mac-hub', 'mac');
    await mac2.rpc('syncInit', { port }); await mac2.rpc('syncStart');
    ctx.check('hub identity survives a crash restart', (await mac2.rpc('selfId')) === macIdBefore);
    ctx.check('hub still knows both devices after restart', (await mac2.rpc('listPeers')).length === 2);
    const s = await pc.rpc('syncWith', { peerId: macIdBefore });
    ctx.check('PC syncs with the restarted hub without re-pairing', s && s.settingsApplied !== undefined);

    // 7. unpair on the PC (satellite leaving its hub): its cache goes to Trash, the hub is told, the key is gone
    await pc.rpc('memAdd', { fact: 'PC cache fact', source: 'local', date: '2026-11-08' });
    await pc.rpc('noteWrite', { rel: 'cache.md', text: 'cached note' });
    const un = await pc.rpc('unpairFull', { id: macIdBefore });
    ctx.check('PC unpair reports a local cache wipe and delivers the notice', un.removed === true && un.wipe === 'local' && un.delivered.includes(macIdBefore), JSON.stringify(un));
    const after = await pc.try('syncWith', { peerId: macIdBefore });
    ctx.check('after unpair the PC cannot sync with the hub', !after.ok && /unknown_peer/.test(after.error.message), after.error && after.error.message);
    ctx.check('the satellite cache was moved out of the working folders (not permanently deleted)', !/PC cache fact/.test(await pc.rpc('memRead')) && !('cache.md' in (await pc.rpc('noteList'))) && (await pc.rpc('dirSnapshot')) && Object.keys(await pc.rpc('dirSnapshot')).some((f) => f.includes('trash/wipe/') && f.endsWith('cache.md')));
    const hubStill = (await mac2.rpc('listPeers')).some((x) => x.name === 'pc');
    ctx.expect('unpairing on the PC is reflected on the hub', !hubStill, {
      kind: 'gap', severity: 'low', title: 'Unpair is one-sided: the hub keeps a paired-peer record (and pair key) for a device that removed it',
      where: ctx.loc('syncDir', 'index.js', "async unpair(id)"), detail: 'Without extensions:true (spec 1) unpair only deletes the local key; the other device keeps listing the peer.' });
  },
};
