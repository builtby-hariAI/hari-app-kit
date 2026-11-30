// Built by Hari - MIT License
'use strict';
const crypto = require('node:crypto');
const { freePort, pairViaCode } = require('../lib/harness');
const rawpeer = require('../lib/rawpeer');
const T0 = Date.UTC(2026, 10, 1, 12, 0, 0);

const lines = (t) => t.split('\n').filter((l) => l.startsWith('- ')).length;

module.exports = {
  id: 'S08', title: 'A paired device that claims to be the hub cannot wipe; only the recorded hub can, and only with the person\'s yes',
  covers: ['wipe from a claimed hub', 'wipe from the real hub (confirm yes / no)', 'wipe lands in Trash', 'satellite-to-satellite data isolation', 'tombstone flood from a paired satellite'],
  async run(ctx) {
    const mac = await ctx.device('mac-hub', 'mac');
    const pc = await ctx.device('pc', 'pc');
    const lap = await ctx.device('laptop', 'pc');
    const hubPort = await freePort();
    await mac.rpc('syncInit', { port: hubPort, role: 'hub', extensions: true });
    await pc.rpc('syncInit', { extensions: true, confirmWipe: 'yes' });
    await lap.rpc('syncInit', { extensions: true, confirmWipe: 'no' });
    const { port: macPort } = await mac.rpc('syncStart');
    const macId = await mac.rpc('selfId'); const pcId = await pc.rpc('selfId'); const lapId = await lap.rpc('selfId');
    ctx.check('PC pairs with the hub', (await pairViaCode(mac, pc, { hubPort: macPort })).ok);
    ctx.check('laptop pairs with the hub', (await pairViaCode(mac, lap, { hubPort: macPort })).ok);

    // data everywhere
    for (let i = 1; i <= 8; i++) await mac.rpc('noteWrite', { rel: `hub-note-${i}.md`, text: `hub note ${i}\n`, mtimeMs: T0 });
    for (let i = 1; i <= 4; i++) await mac.rpc('memAdd', { fact: `Hub fact number ${i}`, source: 'owner', date: '2026-11-01' });
    await pc.rpc('syncWith', { peerId: macId }); await lap.rpc('syncWith', { peerId: macId });
    ctx.check('set-up: both satellites hold a cache of the hub data', Object.keys(await pc.rpc('noteList')).length === 8 && lines(await lap.rpc('memRead')) === 4);

    // ---------- the real hub asks a satellite to wipe: only with the person's yes ----------
    const un = await mac.rpc('unpairFull', { id: lapId });
    ctx.check('hub unpairs a satellite that is not listening: a wipe is queued, not lost', un.removed === true && un.wipe === 'queued', JSON.stringify(un));
    const lapSync = await lap.try('syncWith', { peerId: macId });
    ctx.check('the laptop sees the wipe notice at its next contact and ASKS its person', (await lap.rpc('wipeAsked')).length === 1, JSON.stringify(lapSync.ok ? lapSync.result : lapSync.error.message));
    ctx.check('the person said no: the laptop keeps all its notes and facts', Object.keys(await lap.rpc('noteList')).length === 8 && lines(await lap.rpc('memRead')) === 4);

    const un2 = await mac.rpc('unpairFull', { id: pcId });
    ctx.check('hub unpairs the PC: wipe queued', un2.wipe === 'queued');
    await pc.try('syncWith', { peerId: macId });
    ctx.check('the PC asked its person, who said yes: the cache is gone from the working folders', (await pc.rpc('wipeAsked')).length === 1 && Object.keys(await pc.rpc('noteList')).length === 0 && !/Hub fact/.test(await pc.rpc('memRead')));
    const snap = await pc.rpc('dirSnapshot');
    ctx.check('...but it was moved to the wipe parking folder, not destroyed (never a permanent delete)', Object.keys(snap).filter((f) => f.includes('trash/wipe/') && f.endsWith('hub-note-1.md')).length === 1 && Object.keys(snap).some((f) => f.includes('trash/wipe/') && f.includes('memory.md')));
    ctx.check('the hub itself lost nothing', Object.keys(await mac.rpc('noteList')).length === 8 && lines(await mac.rpc('memRead')) === 4);

    // ---------- two satellites paired to each other: one claims to be the hub ----------
    const mac2 = await ctx.device('mac-hub2', 'mac'); const pc2 = await ctx.device('pc-victim', 'pc'); const lap2 = await ctx.device('laptop-rogue', 'pc');
    const hub2Port = await freePort();
    await mac2.rpc('syncInit', { port: hub2Port, role: 'hub', extensions: true });
    await pc2.rpc('syncInit', { extensions: true, confirmWipe: 'yes' });
    await lap2.rpc('syncInit', { extensions: true, confirmWipe: 'yes' });
    const { port: m2 } = await mac2.rpc('syncStart');
    await pairViaCode(mac2, pc2, { hubPort: m2 }); await pairViaCode(mac2, lap2, { hubPort: m2 });
    for (let i = 1; i <= 6; i++) await mac2.rpc('noteWrite', { rel: `h2-note-${i}.md`, text: `h2 ${i}\n`, mtimeMs: T0 });
    for (let i = 1; i <= 5; i++) await mac2.rpc('memAdd', { fact: `Second hub fact ${i}`, source: 'owner', date: '2026-11-01' });
    await pc2.rpc('syncWith', { peerId: await mac2.rpc('selfId') });
    await pc2.rpc('noteWrite', { rel: 'pc-only-secret.md', text: 'victim private note\n', mtimeMs: T0 });
    const pc2Port = (await pc2.rpc('syncStart')).port; const pc2Id = await pc2.rpc('selfId'); const lap2Id = await lap2.rpc('selfId');
    // the person pairs the laptop to the PC, telling both that the other is a satellite
    const sat = await pairViaCode(pc2, lap2, { hubPort: pc2Port, hubSays: 'satellite', connSays: 'satellite' });
    ctx.check('PC and laptop pair directly as two satellites', sat.ok, sat.error);
    ctx.check('the PC recorded the laptop as a satellite', (await pc2.rpc('peerRecord', { id: lap2Id })).role === 'satellite');
    const key = (await lap2.rpc('peerKey', { id: pc2Id })).pairKey;

    // a. wipe claimed from a satellite
    const s1 = await rawpeer.session(pc2Port, lap2Id, key);
    ctx.check('rogue satellite opens an authenticated session to the PC (it IS paired)', !!s1.ch, s1.error);
    await s1.ch.send({ t: 'wipe', role: 'hub', i_am_hub: true });
    const ans = await s1.ch.recv(3000).catch((e) => ({ t: 'error:' + e.message }));
    s1.conn.close();
    ctx.check('the PC answers "refused" to a wipe from a device it recorded as satellite, even though the person would say yes', ans.t === 'refused', JSON.stringify(ans));
    ctx.check('the PC never even asked its person', (await pc2.rpc('wipeAsked')).length === 0);
    ctx.check('the PC still has all its data', 'pc-only-secret.md' in await pc2.rpc('noteList') && Object.keys(await pc2.rpc('noteList')).length === 7);

    // b. a satellite tries to wipe the hub
    const k2 = (await lap2.rpc('peerKey', { id: await mac2.rpc('selfId') })).pairKey;
    const s2 = await rawpeer.session(m2, lap2Id, k2);
    await s2.ch.send({ t: 'wipe' });
    const ans2 = await s2.ch.recv(3000).catch((e) => ({ t: 'error:' + e.message }));
    s2.conn.close();
    ctx.check('a wipe sent to the hub is refused', ans2.t === 'refused', JSON.stringify(ans2));
    ctx.check('the hub keeps all its data', Object.keys(await mac2.rpc('noteList')).length === 6 && lines(await mac2.rpc('memRead')) === 5);

    // c. satellite-to-satellite: can the rogue read the victim's private note by asking for it?
    const s3 = await rawpeer.session(pc2Port, lap2Id, key);
    await s3.ch.send({ t: 'offer', memory: '', manifest: {}, settings: {} });
    const reply = await s3.ch.recv(3000).catch(() => null);
    ctx.check('the PC reveals no notes or memory in its reply to a satellite peer', reply && reply.t === 'reply' && Object.keys(reply.manifest || {}).length === 0 && reply.memory === '', JSON.stringify(reply && { m: Object.keys(reply.manifest || {}), mem: reply.memory }));
    await s3.ch.send({ t: 'want', paths: ['pc-only-secret.md', 'h2-note-1.md'] });
    await s3.ch.send({ t: 'end' });
    const got = [];
    for (;;) { const m = await s3.ch.recv(2000).catch(() => null); if (!m || m.t === 'end') break; if (m.t === 'file') got.push(m.path + ':' + Buffer.from(m.data, 'base64').toString('utf8').trim()); }
    s3.conn.close();
    ctx.expect('a satellite cannot download files from another satellite by asking for them by name', got.length === 0, {
      kind: 'bug', severity: 'medium', title: 'The sensitive-data rule is not enforced on the `want` list: a paired satellite can pull any note file from another satellite (or a hub) by path',
      where: ctx.loc('syncDir', 'index.js', /const outgoing = snapshotFiles\(w\.paths\)/),
      detail: `plan(peer).sens only gates the manifest, memory and tombstones. runResponder() then serves snapshotFiles(w.paths) for whatever paths the peer sends, even when p.useNotes is false. A device that is paired but must not see notes (satellite to satellite, or a hub that chose not to cache) receives: ${got.join(' | ') || '-'}. Fix: snapshotFiles(p.useNotes ? w.paths : []).` });

    // d. tombstone flood from a paired satellite to the hub (no wipe message, only delete notices)
    const hubNotesBefore = await mac2.rpc('noteList'); const hubMemBefore = await mac2.rpc('memRead');
    const tombsNotes = {}; for (const n of Object.keys(hubNotesBefore)) tombsNotes[n] = { d: Date.now(), r: 0, h: '' };
    const tombsMem = {}; for (let i = 1; i <= 5; i++) tombsMem[`second hub fact ${i}`] = { d: Date.now(), r: 0 };
    const s4 = await rawpeer.session(m2, lap2Id, k2);
    await s4.ch.send({ t: 'offer', memory: '', manifest: {}, settings: {}, tombs: { notes: tombsNotes, memory: tombsMem } });
    await s4.ch.recv(3000).catch(() => null);
    s4.conn.close();
    await ctx.sleep(200);
    const notesAfter = await mac2.rpc('noteList'); const memAfter = await mac2.rpc('memRead');
    ctx.check('the mass-delete guard keeps the hub notes when a satellite announces deletes for ALL of them', Object.keys(notesAfter).length === Object.keys(hubNotesBefore).length, `${Object.keys(notesAfter).length}/${Object.keys(hubNotesBefore).length}`);
    ctx.expect('a paired satellite cannot empty the hub memory with one batch of delete notices', lines(memAfter) === lines(hubMemBefore), {
      kind: 'bug', severity: 'medium', title: 'No mass-delete guard for memory facts: one tombstone batch from a paired satellite empties the hub memory.md',
      where: ctx.loc('syncDir', 'index.js', /function mergeMem\(/),
      detail: `Notes are protected by looksLikeMassDelete(); facts are not: mergeMem() applies every tombstone it is given (up to 500 per message). A compromised or buggy satellite removed ${lines(hubMemBefore) - lines(memAfter)} of ${lines(hubMemBefore)} facts from the hub in one session, with no confirmation. The facts land in the hub Trash (90 days), so it is recoverable, but it is the wipe the role rules are meant to prevent.` });
    // e. repeated partial note deletes
    for (let round = 0; round < 4; round++) {
      const cur = Object.keys(await mac2.rpc('noteList')).filter((n) => !/conflict/.test(n));
      const take = Math.max(0, Math.min(cur.length - 1, Math.floor((cur.length - 1) / 2)));
      const tn = {}; for (const n of cur.slice(0, take)) tn[n] = { d: Date.now(), r: 0, h: '' };
      const sx = await rawpeer.session(m2, lap2Id, k2); await sx.ch.send({ t: 'offer', memory: '', manifest: {}, settings: {}, tombs: { notes: tn, memory: {} } }); await sx.ch.recv(3000).catch(() => null); sx.conn.close();
      await ctx.sleep(80);
    }
    const left = Object.keys(await mac2.rpc('noteList')).length;
    ctx.expect('repeated sessions from a paired satellite cannot delete most of the hub notes', left > 3, {
      kind: 'bug', severity: 'low', title: 'The note mass-delete guard is per session: four sessions of "just under half" delete notices remove almost every hub note',
      where: ctx.loc('syncDir', 'index.js', /function looksLikeMassDelete/),
      detail: `looksLikeMassDelete() judges one session at a time, so a paired satellite repeating the sync leaves ${left} of ${Object.keys(hubNotesBefore).length} notes on the hub. Everything is in Trash (recoverable), nothing is permanently deleted. A rolling budget per peer per day (and a hub-side notice) would close it.` });
    void crypto;
  },
};
