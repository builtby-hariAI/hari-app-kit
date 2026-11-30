// Built by Hari - MIT License
'use strict';
const path = require('node:path');
const { raw, bearer, readToken, phone } = require('../lib/http');
const { pairedTrio } = require('../lib/topology');

async function until(fn, ms = 4000, step = 50) {
  const t0 = Date.now();
  for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t0 > ms) return v; await new Promise((r) => setTimeout(r, step)); }
}

module.exports = {
  id: 'S05', title: 'Game Mode on the PC pauses the PC AI; the Mac hub keeps answering the iPhone',
  covers: ['PC Manager /v1/game_mode', '/v1/game_detect', 'HariAI PcManagerLink', 'brain refuses with game_mode', 'mid-stream refusal', 'hub unaffected', 'PC Manager auth'],
  async run(ctx) {
    const { pc, mac, macId } = await pairedTrio(ctx, { hubProvider: true, pcProvider: true, pcLink: true });
    const pcSyncPort = (await pc.rpc('syncStart')).port; const pcId = await pc.rpc('selfId');
    await mac.rpc('setPeerAddr', { id: pcId, host: '127.0.0.1', port: pcSyncPort });
    const capsBefore = await mac.rpc('syncCaps', { peerId: pcId });
    ctx.check('hub asks the PC what it can do (caps): brain serving, Game Mode off', capsBefore.brainServing === true && capsBefore.gameMode === false && capsBefore.features.includes('brain'), JSON.stringify(capsBefore));
    const disc = path.join(pc.dir, 'disc');
    const pcm = await pc.rpc('pcmStart', { discoveryFolder: disc });
    const token = readToken(pcm.tokenPath);
    const pcmCall = (method, p, body, headers = {}) => raw({ port: pcm.port, method, path: p, headers: { ...bearer(token), ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...headers }, body });
    await pc.rpc('linkStart', { kitDir: disc, pollMs: 60 });
    const pcBrain = await pc.rpc('brainStart', { modelName: 'pc-mock', useLink: true, delayMs: 120 });
    const macBrain = await mac.rpc('brainStart', { modelName: 'mac-mock', delayMs: 20 });
    const iphoneToPc = phone(pcBrain.port); const iphoneToMac = phone(macBrain.port);
    const pairTo = async (dev, ph) => { const { code } = await dev.rpc('brainPairing'); const r = await ph.pair(code); return r.json && r.json.token; };
    const tokPc = await pairTo(pc, iphoneToPc); const tokMac = await pairTo(mac, iphoneToMac);
    ctx.check('the iPhone is paired with both brains using their 6-digit codes', !!tokPc && !!tokMac);
    const link0 = await pc.rpc('linkStatus');
    ctx.check('HariAI sees PC Manager through its discovery file, Game Mode off', link0.available === true && link0.active === false, JSON.stringify(link0));

    // before: both answer
    const a1 = await iphoneToPc.chat(tokPc); const a2 = await iphoneToMac.chat(tokMac);
    ctx.check('before Game Mode both brains answer the iPhone', a1.status === 200 && /pc-mock/.test(a1.text) && a2.status === 200 && /mac-mock/.test(a2.text));

    // game detect signal (HariAI polls it to unload the AI on its own)
    await pc.rpc('pcmDetect', { detected: true, reason: 'known-game' });
    const gd = await pcmCall('GET', '/v1/game_detect');
    ctx.check('GET /v1/game_detect reports the game that started', gd.status === 200 && gd.json.detected === true && gd.json.reason === 'known-game', gd.text);
    await pc.rpc('pcmDetect', { detected: false });

    // Game Mode ON (a remote caller, like HariAI or a phone, via PC Manager's local API)
    const on = await pcmCall('POST', '/v1/game_mode', { active: true });
    ctx.check('POST /v1/game_mode {active:true} turns Game Mode on', on.status === 200 && on.json.active === true, on.text.slice(0, 200));
    const fx = await pc.rpc('pcmFx');
    ctx.check('Game Mode unloaded the PC model and stopped HariAI voice', fx.unloaded.includes('mock-model:7b') && fx.voice[0] === false, JSON.stringify(fx));
    ctx.check('a remote request never closed any browser', fx.closed.length === 0);
    const st = await pcmCall('GET', '/v1/game_mode');
    ctx.check('GET /v1/game_mode says active', st.json.active === true);
    ctx.check('HariAI notices through its link within a couple of seconds', !!(await until(async () => (await pc.rpc('linkStatus')).active === true)));

    const callsBefore = (await pc.rpc('brainStats')).calls;
    const blocked = await iphoneToPc.chat(tokPc);
    ctx.check('the PC brain refuses the iPhone with game_mode (503)', blocked.status === 503 && blocked.json && blocked.json.error === 'game_mode', blocked.text);
    ctx.check('the PC model was not run while Game Mode is on', (await pc.rpc('brainStats')).calls === callsBefore);
    const pairBlocked = await pcm.port && await (async () => { const { code } = await pc.rpc('brainPairing'); return iphoneToPc.pair(code, 'late'); })();
    ctx.check('pairing a new device with the PC brain is also refused during Game Mode', pairBlocked.status === 503, pairBlocked.text);

    const macOk = await iphoneToMac.chat(tokMac, 'still there?');
    ctx.check('the Mac hub keeps answering the iPhone while the PC games', macOk.status === 200 && /mac-mock/.test(macOk.text) && macOk.events.some((e) => e.done), macOk.text);
    ctx.check('the Mac hub was not told about Game Mode (its model ran)', (await mac.rpc('brainStats')).calls >= 2);

    // Game Mode OFF resumes the PC brain
    const off = await pcmCall('POST', '/v1/game_mode', { active: false });
    ctx.check('POST /v1/game_mode {active:false} turns it off', off.status === 200 && off.json.active === false, off.text.slice(0, 200));
    await until(async () => (await pc.rpc('linkStatus')).active === false);
    const back = await iphoneToPc.chat(tokPc);
    ctx.check('after Game Mode the PC brain answers again', back.status === 200 && /pc-mock/.test(back.text), back.text);

    // Game Mode starting in the MIDDLE of a stream
    const midP = iphoneToPc.chat(tokPc, 'long answer please', { timeout: 10000 });
    await new Promise((r) => setTimeout(r, 250));
    await pcmCall('POST', '/v1/game_mode', { active: true });
    const mid = await midP;
    ctx.check('Game Mode in the middle of a stream cuts it with a game_mode event (no hang, no done)', mid.status === 200 && mid.events.some((e) => e.error === 'game_mode') && !mid.events.some((e) => e.done), JSON.stringify(mid.events.map((e) => e.token || e.error || e.done)));
    ctx.check('the PC model was aborted by the cut', !!(await until(async () => (await pc.rpc('brainStats')).aborted >= 1)));
    const hubDuring = await iphoneToMac.chat(tokMac, 'and now?');
    ctx.check('the hub still answers after the PC cut its own stream', hubDuring.status === 200 && hubDuring.events.some((e) => e.done));

    // the same game, seen over the sync wire: the PC reports it and refuses brain requests from the hub
    const capsGame = await mac.rpc('syncCaps', { peerId: pcId });
    ctx.check('caps now say Game Mode on, brain not serving', capsGame.gameMode === true && capsGame.brainServing === false, JSON.stringify(capsGame));
    const hubAsksPc = await mac.rpc('askHomeBrain', { peerId: pcId, content: 'hello PC' });
    ctx.check('a home-brain request to the gaming PC over sync is refused with game_mode', hubAsksPc.ok === false && /game_mode/.test(hubAsksPc.error), JSON.stringify(hubAsksPc.error));
    ctx.check('the PC sync provider never ran', (await pc.rpc('syncProviderStats')).calls === 0);
    const pcAsksHub = await pc.rpc('askHomeBrain', { peerId: macId, content: 'PC is gaming, hub please answer' });
    ctx.check('while it games, the PC can still ask the Mac hub over sync and gets a streamed answer', pcAsksHub.ok === true && /mac-sync-mock/.test(pcAsksHub.text) && pcAsksHub.events.length >= 3, JSON.stringify(pcAsksHub.error || pcAsksHub.text));

    // PC Manager API hardening
    ctx.check('no token: 401', (await raw({ port: pcm.port, path: '/v1/game_mode' })).status === 401);
    ctx.check('wrong token: 401', (await raw({ port: pcm.port, path: '/v1/game_mode', headers: bearer('0'.repeat(64)) })).status === 401);
    ctx.check('foreign Host header (DNS rebinding): 403', (await pcmCall('GET', '/v1/game_mode', undefined, { host: 'evil.example' })).status === 403);
    ctx.check('browser Origin header (CORS): 403', (await pcmCall('GET', '/v1/game_mode', undefined, { origin: 'http://evil.example' })).status === 403);
    ctx.check('malformed body is rejected, state unchanged', (await pcmCall('POST', '/v1/game_mode', { active: 'yes' })).status === 400 && (await pcmCall('GET', '/v1/game_mode')).json.active === true);
    ctx.check('wrong content type is rejected (415)', (await raw({ port: pcm.port, method: 'POST', path: '/v1/game_mode', headers: { ...bearer(token), 'content-type': 'text/plain' }, body: 'active=false' })).status === 415);

    // does HariAI's engine-level default Game Mode client find the file PC Manager really writes?
    const stale = require(require('node:path').join(require('../lib/sources').SRC.localApiDir, '..', '..', 'ai', 'core', 'src', 'pcmanager.js'));
    const wantName = require('node:path').basename(pcm.discoveryPath);
    ctx.expect('HariAI core default Game Mode client looks for the discovery file PC Manager writes', require('node:path').basename(stale.defaultDiscoveryPath()) === wantName, {
      kind: 'bug', severity: 'low', title: 'HariAI ai/core createPcManagerGameMode() default looks for PC-Manager/api.json under BuiltByHari, but PC Manager (kit local API) writes HariApps/discovery/pcmanager.json',
      where: ctx.loc(stale.__filename || require('node:path').join(require('../lib/sources').SRC.localApiDir, '..', '..', 'ai', 'core', 'src', 'pcmanager.js'), 'pcmanager.js', /BuiltByHari/),
      detail: `The shell avoids it by passing its own PcManagerLink (electron/pcm.js, which reads both), but any engine built without cfg.gameMode silently never sees Game Mode: it would look for ${require('node:path').basename(stale.defaultDiscoveryPath())} while PC Manager writes ${wantName}. Also its discover() would reject the new file shape only if host differs (it does not).` });

    // PC Manager goes away while the game is still running
    await pcmCall('POST', '/v1/game_mode', { active: true });
    await pc.rpc('pcmStop');
    await until(async () => (await pc.rpc('linkStatus')).available === false);
    const link2 = await pc.rpc('linkStatus');
    const resumed = await iphoneToPc.chat(tokPc);
    ctx.check('PC Manager gone: HariAI reports it unavailable instead of crashing', link2.available === false);
    ctx.expect('with PC Manager unreachable during a game, the PC AI stays paused', resumed.status !== 200, {
      kind: 'gap', severity: 'low', title: 'Game Mode link fails open: if PC Manager stops or hangs mid-game, HariAI treats it as "Game Mode off" and the PC AI resumes',
      where: ctx.loc('linkFile', 'pcm.js', /\{ active: false, since: null, available: false, at: Date.now\(\) \}/),
      detail: 'refresh() maps an unreachable API to active:false, so a PC Manager crash/restart during a game lets the home brain start the model again and cost FPS. Keeping the last known state for a short grace period would avoid it.' });
  },
};
