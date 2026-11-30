// Built by Hari - MIT License
'use strict';
const { pairedTrio } = require('../lib/topology');
const T0 = Date.UTC(2026, 10, 1, 12, 0, 0);

module.exports = {
  id: 'S03', title: 'Deletes propagate (tombstones) for notes and memory facts, with Trash and mass-delete protection',
  covers: ['note delete', 'memory fact delete', 'resurrection', 'tombstones', 'Trash restore', 'mass delete guard', 'spec-1 default without extensions'],
  async run(ctx) {
    // ---------- phase A: extensions on (tombstones) ----------
    const { mac, pc, laptop, macId } = await pairedTrio(ctx, { laptop: true, extensions: true });
    await mac.rpc('noteWrite', { rel: 'keep.md', text: 'keep me\n', mtimeMs: T0 });
    await mac.rpc('noteWrite', { rel: 'private-plan.md', text: 'delete me everywhere\n', mtimeMs: T0 });
    await mac.rpc('noteWrite', { rel: 'hub-deletes-this.md', text: 'the hub removes this one\n', mtimeMs: T0 });
    await mac.rpc('noteWrite', { rel: 'extra1.md', text: 'e1\n', mtimeMs: T0 });
    await mac.rpc('noteWrite', { rel: 'extra2.md', text: 'e2\n', mtimeMs: T0 });
    await mac.rpc('memAdd', { fact: 'Delete this fact everywhere', source: 'owner', date: '2026-11-01' });
    await mac.rpc('memAdd', { fact: 'Keep this fact', source: 'owner', date: '2026-11-01' });
    await pc.rpc('syncWith', { peerId: macId });
    await laptop.rpc('syncWith', { peerId: macId });
    ctx.check('set-up: PC and laptop received the notes and facts', Object.keys(await pc.rpc('noteList')).length === 5 && /Delete this fact/.test(await laptop.rpc('memRead')));

    // the person deletes on the PC (product delete helpers: tombstone + Trash)
    await pc.rpc('noteDelete', { rel: 'private-plan.md' });
    await pc.rpc('memDelete', { fact: 'Delete this fact everywhere' });
    await pc.rpc('syncWith', { peerId: macId });
    await laptop.rpc('syncWith', { peerId: macId });
    const hubNotes = await mac.rpc('noteList'); const hubMem = await mac.rpc('memRead');
    const lapNotes = await laptop.rpc('noteList'); const lapMem = await laptop.rpc('memRead');
    ctx.check('a note deleted on the PC is gone on the hub and the laptop', !('private-plan.md' in hubNotes) && !('private-plan.md' in lapNotes));
    ctx.check('a fact deleted on the PC is gone on the hub and the laptop', !/Delete this fact/.test(hubMem) && !/Delete this fact/.test(lapMem));
    ctx.check('the kept note and fact survive everywhere', 'keep.md' in hubNotes && 'keep.md' in lapNotes && /Keep this fact/.test(hubMem) && /Keep this fact/.test(lapMem));
    ctx.check('the deleted note is not destroyed: the hub has it in Trash', (await mac.rpc('listTrash')).some((t) => t.kind === 'note' && t.path === 'private-plan.md'));
    ctx.check('the deleted fact is in the hub Trash too', (await mac.rpc('listTrash')).some((t) => t.kind === 'memory' && /Delete this fact/.test(t.fact)));

    // the person deletes with the file manager on the hub (plain unlink, no helper)
    await mac.rpc('noteDelete', { rel: 'hub-deletes-this.md' });
    await pc.rpc('syncWith', { peerId: macId }); await pc.rpc('syncWith', { peerId: macId });
    ctx.check('a note deleted on the hub disappears on the PC after sync', !('hub-deletes-this.md' in await pc.rpc('noteList')) && 'keep.md' in await pc.rpc('noteList'));
    const plain = await pc.rpc('noteDelete', { rel: 'extra1.md' }); void plain;

    // restore from Trash revives it on every device
    const t = (await mac.rpc('listTrash')).find((x) => x.kind === 'note' && x.path === 'private-plan.md');
    ctx.check('restoring from the hub Trash works', (await mac.rpc('restoreNote', { rel: 'private-plan.md', deletedAt: t.deletedAt })) === true);
    await pc.rpc('syncWith', { peerId: macId }); await pc.rpc('syncWith', { peerId: macId });
    ctx.check('the restored note comes back on the PC (restore beats the old tombstone)', (await pc.rpc('noteList'))['private-plan.md'] === 'delete me everywhere\n');

    // mass delete is held back, never propagated (unmounted drive / eviction)
    const before = Object.keys(await mac.rpc('noteList')).length;
    for (const n of Object.keys(await pc.rpc('noteList'))) await pc.rpc('noteUnlink', { rel: n }); // like emptying the folder in the file manager
    const sum = await pc.rpc('syncWith', { peerId: macId });
    ctx.check('the PC deleting EVERYTHING is held back by the mass-delete guard (hub keeps its notes)', Object.keys(await mac.rpc('noteList')).length === before && sum.deletesHeld > 0, JSON.stringify(sum));

    // ---------- phase B: the default spec-1 configuration (extensions OFF) ----------
    const B = await pairedTrioB(ctx);
    ctx.expect('with the default spec-1 settings (extensions off) a note deleted on the PC stays deleted', B.noteGone, {
      kind: 'gap', severity: 'low', title: 'Deletes only propagate when the host passes extensions:true; with the default (spec 1) a deleted note returns at the next sync',
      where: ctx.loc('syncDir', 'index.js', /extensions = false/),
      detail: 'By design (spec additions are opt-in), but any app that forgets the flag silently resurrects deleted private notes and facts. The Windows host must pass extensions:true.' });
    ctx.expect('with the default spec-1 settings a fact deleted on the PC stays deleted', B.factGone, {
      kind: 'gap', severity: 'low', title: 'Deletes only propagate when the host passes extensions:true; with the default (spec 1) a deleted note returns at the next sync',
      where: ctx.loc('syncDir', 'index.js', /extensions = false/), detail: 'Same as above, for memory facts.' });
  },
};

async function pairedTrioB(ctx) {
  const mac = await ctx.device('mac-b', 'mac'); const pc = await ctx.device('pc-b', 'pc');
  const { freePort, pairViaCode } = require('../lib/harness');
  const port = await freePort();
  await mac.rpc('syncInit', { port, role: 'hub', extensions: false }); const { port: p } = await mac.rpc('syncStart');
  await pc.rpc('syncInit', { extensions: false });
  const r = await pairViaCode(mac, pc, { hubPort: p });
  ctx.check('phase B: pair with extensions off', r.ok, r.error);
  const macId = await mac.rpc('selfId');
  await mac.rpc('noteWrite', { rel: 'gone.md', text: 'x\n', mtimeMs: T0 });
  await mac.rpc('memAdd', { fact: 'Gone fact', source: 'owner', date: '2026-11-01' });
  await pc.rpc('syncWith', { peerId: macId });
  await pc.rpc('noteDelete', { rel: 'gone.md' }); await pc.rpc('memDelete', { fact: 'Gone fact' });
  await pc.rpc('syncWith', { peerId: macId }); await pc.rpc('syncWith', { peerId: macId });
  return { noteGone: !('gone.md' in await pc.rpc('noteList')) && !('gone.md' in await mac.rpc('noteList')), factGone: !/Gone fact/.test(await pc.rpc('memRead')) && !/Gone fact/.test(await mac.rpc('memRead')) };
}
