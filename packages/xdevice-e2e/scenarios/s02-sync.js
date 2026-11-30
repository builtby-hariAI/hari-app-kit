// Built by Hari - MIT License
'use strict';
const { pairedTrio } = require('../lib/topology');

const T0 = Date.UTC(2026, 10, 1, 12, 0, 0);

module.exports = {
  id: 'S02', title: 'Memory and notes sync both ways across hub + two connected devices, with conflicts',
  covers: ['memory merge', 'notes sync', 'conflict copies', 'three devices via the hub', 'convergence'],
  async run(ctx) {
    const { mac, pc, laptop, macId } = await pairedTrio(ctx, { laptop: true });

    // --- memory: both sides add different facts, plus one fact edited on both sides
    await pc.rpc('memAdd', { fact: 'Hari prefers dark mode', source: 'owner', date: '2026-11-01' });
    await mac.rpc('memAdd', { fact: 'The Mac hub lives in the study', source: 'owner', date: '2026-11-02' });
    await pc.rpc('memAdd', { fact: 'Favourite editor is Neovim', source: 'local', date: '2026-11-03' });
    await mac.rpc('memAdd', { fact: 'Favourite editor is neovim', source: 'owner', date: '2026-11-05' }); // same fact, other case, newer
    const s1 = await pc.rpc('syncWith', { peerId: macId });
    ctx.check('first sync reports memory changed on the PC', s1.memoryChanged === true);
    const pcMem = await pc.rpc('memRead'); const macMem = await mac.rpc('memRead');
    ctx.check('PC and hub memory are byte-identical after one sync (converged)', pcMem === macMem);
    ctx.check('all three distinct facts are present once', /dark mode/.test(pcMem) && /study/.test(pcMem) && (pcMem.match(/ditor is/gi) || []).length === 1);
    ctx.check('the newer date wins for the conflicting fact (owner, 2026-11-05)', /neovim \(source: owner, date: 2026-11-05\)/.test(macMem));

    // --- laptop gets everything through the hub, and adds its own
    await laptop.rpc('memAdd', { fact: 'Laptop is used on trains', source: 'local', date: '2026-11-06' });
    await laptop.rpc('syncWith', { peerId: macId });
    await pc.rpc('syncWith', { peerId: macId });
    const pc2 = await pc.rpc('memRead'); const mac2 = await mac.rpc('memRead');
    ctx.check('laptop fact reached the PC via the hub', /trains/.test(pc2));
    ctx.check('hub and PC memory converge after a second round', pc2 === mac2);
    await laptop.rpc('syncWith', { peerId: macId });
    ctx.check('laptop converges too', (await laptop.rpc('memRead')) === mac2);

    // --- notes both ways, including a sub-folder
    await pc.rpc('noteWrite', { rel: 'ideas/pc-note.md', text: '# from the PC\n', mtimeMs: T0 });
    await mac.rpc('noteWrite', { rel: 'hub-note.md', text: '# from the hub\n', mtimeMs: T0 });
    await laptop.rpc('noteWrite', { rel: 'laptop.txt', text: 'laptop text', mtimeMs: T0 });
    for (const d of [pc, laptop, pc, laptop]) await d.rpc('syncWith', { peerId: macId });
    const notes = [await pc.rpc('noteList'), await mac.rpc('noteList'), await laptop.rpc('noteList')];
    const expected = ['hub-note.md', 'ideas/pc-note.md', 'laptop.txt'];
    ctx.check('all three devices have all three notes (incl. sub-folder)', notes.every((n) => JSON.stringify(Object.keys(n).sort()) === JSON.stringify(expected)), notes.map((n) => Object.keys(n).join(',')).join(' | '));

    // --- note conflict: shared note edited on PC and hub since the last sync
    await mac.rpc('noteWrite', { rel: 'shared.md', text: 'v1 shared\n', mtimeMs: T0 });
    await pc.rpc('syncWith', { peerId: macId });
    await pc.rpc('noteWrite', { rel: 'shared.md', text: 'v2 edited on the PC\n', mtimeMs: T0 + 1000 * 1000 });
    await mac.rpc('noteWrite', { rel: 'shared.md', text: 'v2 edited on the hub\n', mtimeMs: T0 + 2000 * 1000 });
    const sc = await pc.rpc('syncWith', { peerId: macId });
    ctx.check('the PC reports exactly one conflict', sc.conflicts === 1, JSON.stringify(sc));
    const pcN = await pc.rpc('noteList'); const macN = await mac.rpc('noteList');
    ctx.check('the newer edit (hub) wins on both devices', pcN['shared.md'] === 'v2 edited on the hub\n' && macN['shared.md'] === 'v2 edited on the hub\n');
    const copyNames = Object.keys(pcN).filter((k) => /^shared \(conflict /.test(k));
    ctx.check('the losing PC edit is kept as a conflict copy, nothing lost', copyNames.length === 1 && pcN[copyNames[0]] === 'v2 edited on the PC\n');
    ctx.check('the conflict copy exists on the hub too, with the same name', macN[copyNames[0]] === 'v2 edited on the PC\n');
    const sc2 = await pc.rpc('syncWith', { peerId: macId });
    ctx.check('a further sync is quiet (no repeated conflict, no churn)', sc2.conflicts === 0 && sc2.notesUpdated === 0, JSON.stringify(sc2));

    // --- a larger note round trips intact
    const big = 'x'.repeat(300 * 1024);
    await pc.rpc('noteWrite', { rel: 'big.md', text: big, mtimeMs: T0 + 3000 * 1000 });
    await pc.rpc('syncWith', { peerId: macId });
    ctx.check('a 300 KB note arrives intact on the hub', (await mac.rpc('noteList'))['big.md'] === big);
  },
};
