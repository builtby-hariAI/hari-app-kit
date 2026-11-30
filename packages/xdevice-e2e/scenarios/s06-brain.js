// Built by Hari - MIT License
'use strict';
const { phone } = require('../lib/http');
const { pairedTrio } = require('../lib/topology');

module.exports = {
  id: 'S06', title: 'Home-brain request from a connected device streams from the hub (and falls back when the hub is gone)',
  covers: ['pair with brain by 6-digit code', 'NDJSON streaming', 'cancel', 'concurrency limit', 'app closed', 'hub down fallback to local model'],
  async run(ctx) {
    // sync-session transport first (spec home-brain.md): the Mac hub serves a model to the paired PC over the encrypted sync session
    const trio = await pairedTrio(ctx, { hubProvider: true, pcProvider: true });
    const { mac, pc, macId } = trio;
    const caps = await pc.rpc('syncCaps', { peerId: macId });
    ctx.check('PC asks the hub for its capabilities: brain serving, role hub', caps.brainServing === true && caps.role === 'hub' && caps.features.includes('brain'), JSON.stringify(caps));
    const first = await pc.rpc('askHomeBrain', { peerId: macId, content: 'Summarise my day' });
    const gaps = first.events.slice(1).map((e, i) => e.at - first.events[i].at);
    ctx.check('over sync: the answer comes from the hub model and streams token by token', first.ok && first.text.startsWith('[mac-sync-mock]') && first.events.length === 5 && Math.max(...gaps) < 400 && first.events[4].at - first.events[0].at >= 120, JSON.stringify({ text: first.text, at: first.events.map((e) => e.at) }));
    ctx.check('the hub provider ran once and the PC provider did not', (await mac.rpc('syncProviderStats')).calls === 1 && (await pc.rpc('syncProviderStats')).calls === 0);
    const cancelled = await pc.rpc('askHomeBrain', { peerId: macId, content: 'cancel me', cancelAfterMs: 90 });
    await ctx.sleep(400);
    ctx.check('cancelling mid-stream stops the hub model', (cancelled.ok === true || cancelled.ok === false) && (await mac.rpc('syncProviderStats')).aborted >= 1, JSON.stringify({ c: cancelled.stopReason || cancelled.error, s: await mac.rpc('syncProviderStats') }));
    const [r1, r2] = await Promise.all([pc.rpc('askHomeBrain', { peerId: macId, content: 'one' }), (async () => { await ctx.sleep(40); return pc.rpc('askHomeBrain', { peerId: macId, content: 'two' }); })()]);
    ctx.check('a second request from the same device while one runs is refused with busy', [r1, r2].some((r) => r.ok === false && /busy/.test(r.error)) && [r1, r2].some((r) => r.ok), JSON.stringify([r1.error, r2.error]));
    await mac.rpc('syncStop'); await pc.try('syncWith', { peerId: macId });
    const gone = await pc.rpc('askHomeBrain', { peerId: macId, content: 'hub is off' });
    ctx.check('hub off: the sync-session request fails cleanly (no hang)', gone.ok === false && /ECONNREFUSED|connect|closed/i.test(gone.error), gone.error);
    await mac.rpc('syncStart');
    ctx.check('hub back: asking works again', (await pc.rpc('askHomeBrain', { peerId: macId, content: 'back?' })).ok === true);

    // HTTP phone/PWA transport next (README of services/brain): a paired device pairs by 6-digit code and reads NDJSON
    const macBrain = await mac.rpc('brainStart', { modelName: 'mac-mock', delayMs: 120 });
    const pcBrain = await pc.rpc('brainStart', { modelName: 'pc-local-mock', delayMs: 10 });

    // the PC (connected device) pairs with the hub brain using the hub's code
    const { code } = await mac.rpc('brainPairing');
    const wrong = await pc.rpc('brainPairRemote', { host: '127.0.0.1', port: macBrain.port, code: code === '000000' ? '111111' : '000000' });
    ctx.check('a wrong code does not pair', wrong.status === 403);
    const paired = await pc.rpc('brainPairRemote', { host: '127.0.0.1', port: macBrain.port, code });
    ctx.check('the right code pairs and returns a device token', paired.status === 200 && typeof paired.body.token === 'string' && paired.body.token.length >= 20);
    const tok = paired.body.token;
    const again = await pc.rpc('brainPairRemote', { host: '127.0.0.1', port: macBrain.port, code });
    ctx.check('the code is single use', again.status === 403);

    // streaming: tokens arrive spread over time, from the hub's model
    const ask = await pc.rpc('brainAsk', { host: '127.0.0.1', port: macBrain.port, token: tok, content: 'Summarise my day' });
    const toks = ask.events.filter((e) => e.token);
    ctx.check('answer comes from the hub model (tagged mac-mock)', ask.status === 200 && /^\[mac-mock\]/.test(ask.text), ask.text);
    ctx.check('it is a real stream: several token lines then done', toks.length >= 5 && ask.events[ask.events.length - 1].done === true);
    ctx.check('tokens are spread over time (first well before last), not buffered into one write', toks[toks.length - 1].at - toks[0].at >= 300, `${toks[0].at} ms -> ${toks[toks.length - 1].at} ms`);
    const hubStats = await mac.rpc('brainStats'); const pcStats = await pc.rpc('brainStats');
    ctx.check('the hub model ran once; the PC local model did not run', hubStats.calls === 1 && pcStats.calls === 0);
    ctx.check('the hub lists the PC as a paired device', hubStats.devices.some((d) => d.name === 'pc'));

    // cancel: the client walks away mid-stream; the hub must stop the model and free the slot
    for (let i = 0; i < 3; i++) await pc.rpc('brainAsk', { host: '127.0.0.1', port: macBrain.port, token: tok, content: 'cancel me', timeoutMs: 250 });
    await ctx.sleep(300);
    const afterCancel = await pc.rpc('brainAsk', { host: '127.0.0.1', port: macBrain.port, token: tok, content: 'still works?' });
    ctx.check('three abandoned streams did not leak slots: the next request is answered (not "busy")', afterCancel.status === 200 && afterCancel.events.some((e) => e.done), JSON.stringify(afterCancel.events.slice(-1)));
    ctx.check('the hub model was aborted for abandoned streams', (await mac.rpc('brainStats')).aborted >= 3);

    // concurrency: 2 streams at once, the third is refused with busy
    const ph = phone(macBrain.port);
    const { code: c2 } = await mac.rpc('brainPairing');
    const iphone = (await ph.pair(c2)).json.token;
    const three = await Promise.all([ph.chat(tok, 'a', { timeout: 10000 }), ph.chat(iphone, 'b', { timeout: 10000 }), (async () => { await ctx.sleep(60); return ph.chat(iphone, 'c', { timeout: 10000 }); })()]);
    const codes = three.map((r) => r.status).sort();
    ctx.check('PC and iPhone stream at the same time; a third simultaneous stream gets 429 busy', codes.join() === '200,200,429' && three.some((r) => r.json && r.json.error === 'busy'), codes.join());

    // hub app closed
    await mac.rpc('brainAppClosing', { closing: true });
    const closed = await ph.chat(iphone);
    ctx.check('hub app closing: requests get app_closed (503)', closed.status === 503 && closed.json.error === 'app_closed');
    await mac.rpc('brainAppClosing', { closing: false });
    ctx.check('hub app open again: answers resume', (await ph.chat(iphone)).status === 200);

    // revoke: hub unpairs the PC
    const dev = (await mac.rpc('brainStats')).devices.find((d) => d.name === 'pc');
    await mac.rpc('brainUnpair', { id: dev.id });
    ctx.check('after the hub unpairs the PC, its token stops working (401) immediately', (await pc.rpc('brainAsk', { host: '127.0.0.1', port: macBrain.port, token: tok })).status === 401);

    // hub goes away: the connected device falls back to its own local model, no hang
    await mac.kill();
    const t0 = Date.now();
    const dead = await pc.rpc('brainAsk', { host: '127.0.0.1', port: macBrain.port, token: iphone });
    ctx.check('hub down: the request fails fast with a connection error', dead.status === 0 && /ECONNREFUSED|fetch failed/i.test(dead.error) && Date.now() - t0 < 3000, `${dead.error} after ${Date.now() - t0} ms`);
    const { code: lc } = await pc.rpc('brainPairing');
    const lt = (await pc.rpc('brainPairRemote', { host: '127.0.0.1', port: pcBrain.port, code: lc })).body.token;
    const local = await pc.rpc('brainAsk', { host: '127.0.0.1', port: pcBrain.port, token: lt, content: 'hub is away' });
    ctx.check('fallback: the PC local model answers instead', local.status === 200 && /pc-local-mock/.test(local.text));
  },
};
