// Built by Hari - MIT License
// Fake api for the browser demo (demo.html). Implements the interface in API.md with timers.
import { normalize, applyPatch } from './state.js';

export function createFakeApi(opts = {}) {
  const flags = { gameMode: false, ...opts };
  let settings = normalize({ voice: false, phoneCompanion: false, deviceSync: false });
  const upd = new Set();
  let ustate = { state: 'idle', version: '1.4.0' };
  const emitU = (s) => { ustate = { ...ustate, ...s, paused: flags.gameMode }; upd.forEach((f) => f(ustate)); };
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  return {
    flags,
    emitUpdate: emitU,
    app: {
      info: async () => ({ version: '1.4.0', platform: 'win32', arch: 'x64', ramGb: 16 }),
      openExternal: async (u) => { console.log('openExternal', u); window.__lastOpened = u; },
      copyText: async (s) => { window.__lastCopied = s; try { await navigator.clipboard.writeText(s); } catch (e) { /* ignore */ } }
    },
    settings: { get: async () => ({ ...settings }), set: async (p) => { settings = applyPatch(settings, p); } },
    updates: {
      getState: async () => ({ ...ustate }),
      check: async () => {
        if (flags.gameMode) return emitU({ state: 'paused' });
        emitU({ state: 'checking' }); await wait(900);
        emitU({ state: 'downloading', version: '1.4.1' }); await wait(1200);
        emitU({ state: 'ready', version: '1.4.1' });
      },
      onChange(cb) { upd.add(cb); return () => upd.delete(cb); }
    },
    sync: { pair: async () => { await wait(300); return { code: '482 913' }; } },
    report: { collect: async () => ({ version: '1.4.0', channel: settings.channel, platform: 'win32', arch: 'x64', ramGb: 16, gameMode: flags.gameMode, recentLog: '12:00:01 started\n12:00:05 sensors ok' }) }
  };
}
