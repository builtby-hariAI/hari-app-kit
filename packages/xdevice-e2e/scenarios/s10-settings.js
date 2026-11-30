// Built by Hari - MIT License
'use strict';
const { pairedTrio } = require('../lib/topology');
const rawpeer = require('../lib/rawpeer');

module.exports = {
  id: 'S10', title: 'Settings sync (allowlist, last writer wins) and settings export/import',
  covers: ['settings allowlist', 'forbidden key names', 'last writer wins', 'hostile remote settings', 'SettingsStore export/import', 'secrets never in settings'],
  async run(ctx) {
    const { mac, pc, macId, macPort } = await pairedTrio(ctx, { extensions: true, allowlist: ['theme', 'accent', 'locale', 'launchPad', 'showBuiltByHari', 'apiToken', 'modelPath'] });
    const now = Date.now();

    // ---------- sync of settings between the devices ----------
    await pc.rpc('settingSet', { key: 'theme', value: 'dark', updatedAt: now - 5000 });
    await mac.rpc('settingSet', { key: 'theme', value: 'light', updatedAt: now - 1000 });
    await pc.rpc('settingSet', { key: 'accent', value: '#ff8800', updatedAt: now });
    await pc.rpc('settingSet', { key: 'apiToken', value: 'sk-should-never-travel', updatedAt: now });
    await pc.rpc('settingSet', { key: 'notAllowlisted', value: 'nope', updatedAt: now });
    await pc.rpc('settingSet', { key: 'modelPath', value: 'C:/models', updatedAt: now });
    await pc.rpc('syncWith', { peerId: macId });
    const pcS = await pc.rpc('settingsGet'); const macS = await mac.rpc('settingsGet');
    ctx.check('last writer wins per key: the newer light theme (hub) replaced the PC dark theme', pcS.theme.value === 'light' && macS.theme.value === 'light');
    ctx.check('an allowlisted key from the PC reached the hub', macS.accent && macS.accent.value === '#ff8800');
    ctx.check('a token-like key never travels, even if someone allowlists it (apiToken)', !('apiToken' in macS));
    ctx.check('keys outside the allowlist never travel', !('notAllowlisted' in macS) && !('modelPath' in macS));
    ctx.check('the hub did not send back anything it should not have', Object.keys(pcS).every((k) => ['theme', 'accent', 'apiToken', 'notAllowlisted', 'modelPath'].includes(k)));
    const files = JSON.stringify(await mac.rpc('dirSnapshot'));
    ctx.check('the secret string appears nowhere in the hub data folder', !(await mac.rpc('memRead')).includes('sk-should') && !files.includes('sk-should'));

    // ---------- a paired device sends hostile settings ----------
    const key = (await pc.rpc('peerKey', { id: macId })).pairKey; const pcId = await pc.rpc('selfId');
    const s = await rawpeer.session(macPort, pcId, key);
    const far = Date.now() + 10 * 365 * 24 * 3600 * 1000;
    await s.ch.send({ t: 'offer', memory: '', manifest: {}, settings: { theme: { value: 'x'.repeat(400 * 1024), updatedAt: far }, locale: { value: { nested: { deep: [1, 2, 3] } }, updatedAt: Date.now() } } });
    await s.ch.recv(3000).catch(() => null); s.conn.close();
    await ctx.sleep(150);
    const after = await mac.rpc('settingsGet');
    const pinned = after.theme && after.theme.updatedAt > Date.now() + 24 * 3600 * 1000;
    ctx.expect('a paired device cannot pin a setting with a far-future timestamp or stuff it with a huge value', !pinned && !(after.theme && String(after.theme.value).length > 1000), {
      kind: 'bug', severity: 'low', title: 'Settings sync accepts any value type/size and any timestamp: a paired device can pin a setting 10 years into the future and stuff 400 KB into it',
      where: ctx.loc('syncDir', 'settings-sync.js', /function mergeSettings/),
      detail: 'mergeSettings() only compares updatedAt numbers. A remote updatedAt in the future makes that key win forever (the person\'s own later change loses), and the value is not type- or length-checked before settings.apply(). tombstones.js already rejects timestamps more than 24 h ahead; settings-sync.js does not. The key allowlist limits the blast radius to theme, accent, locale, launchPad, showBuiltByHari.' });
    ctx.expect('a nested object value is not accepted for a plain setting', !(after.locale && typeof after.locale.value === 'object'), {
      kind: 'bug', severity: 'low', title: 'Settings sync accepts any value type/size and any timestamp: a paired device can pin a setting 10 years into the future and stuff 400 KB into it',
      where: ctx.loc('syncDir', 'settings-sync.js', /function filterOut/), detail: 'filterOut() copies v.value as is (object, array, 400 KB string).' });

    // ---------- export / import (HariAI SettingsStore: get() = export, set(json) = import) ----------
    const exp = await pc.rpc('settingsStoreImport', { json: JSON.stringify({ name: 'Hari PC', theme: 'dark', idleMinutes: 20, aiModelId: 'qwen-test' }) });
    const exported = JSON.stringify(await pc.rpc('settingsStoreExport'));
    const onMac = await mac.rpc('settingsStoreImport', { json: exported });
    ctx.check('export from the PC imported on the Mac gives identical settings', JSON.stringify(onMac) === exported && exp.name === 'Hari PC');
    const hostileJson = '{"theme":"neon<script>","hotkey":"Ctrl+Alt+Del<>","idleMinutes":99999,"name":"' + 'N'.repeat(5000) + '","aiModelId":"../../evil","claudeMode":"rm -rf","__proto__":{"polluted":true},"constructor":{"prototype":{"polluted2":true}},"apiKey":"sk-leak","claudeApiKey":"sk-leak2","channel":"nightly"}';
    const imp = await mac.rpc('settingsStoreImport', { json: hostileJson });
    const text = await mac.rpc('settingsStoreFile');
    ctx.check('import clamps a hostile file: theme/hotkey/channel/claudeMode fall back to defaults, idleMinutes capped, name truncated', imp.theme === 'system' && imp.hotkey === 'Control+Space' && imp.channel === 'stable' && imp.claudeMode === 'cli' && imp.idleMinutes === 240 && imp.name.length === 40, JSON.stringify(imp).slice(0, 300));
    ctx.check('unknown keys (apiKey, __proto__, constructor) are dropped and nothing is polluted', !text.includes('sk-leak') && !('polluted' in {}) && !('polluted2' in {}) && !('apiKey' in imp));
    const flipped = await mac.rpc('settingsStoreImport', { json: JSON.stringify({ homeBrain: true, lanMode: true }) });
    ctx.expect('importing a settings file cannot switch on network exposure (homeBrain, lanMode) without a confirmation', !(flipped.homeBrain && flipped.lanMode), {
      kind: 'gap', severity: 'low', title: 'No dedicated settings export/import exists; SettingsStore.set() (the only import path) accepts homeBrain and lanMode from a file',
      where: ctx.loc('settingsFile', 'settings.js', /set\(patch\)/),
      detail: 'There is no exportSettings/importSettings API or UI in the Windows code, so this scenario drives SettingsStore.get()/set(). Whatever builds Import on top must exclude or confirm homeBrain, lanMode and the update channel; normalize() currently lets all of them through.' });
    ctx.check('the Claude API key never appears in the exported settings (it lives in KeyVault, not settings.json)', !JSON.stringify(await mac.rpc('settingsStoreExport')).toLowerCase().includes('apikey') && !(await mac.rpc('settingsStoreFile')).includes('sk-'));
  },
};
