// Built by Hari - MIT License
'use strict';
const { contextBridge, ipcRenderer } = require('electron');
const call = (ch, ...a) => ipcRenderer.invoke(ch, ...a);

// The window can only call these. Nothing here exposes files, shell or Node.
contextBridge.exposeInMainWorld('assistant', {
  boot: () => call('app:boot'),
  send: (text) => call('chat:send', text),
  undo: () => call('chat:undo'),
  memory: {
    list: () => call('memory:list'),
    confirm: (id) => call('memory:confirm', id),
    reject: (id) => call('memory:reject', id),
    forget: (id) => call('memory:forget', id),
  },
  openPersonality: () => call('personality:open'),
  voice: {
    press: () => call('voice:press'),
    release: () => call('voice:release'),
    onText: (cb) => ipcRenderer.on('voice:text', (_e, t) => cb(t)),
    onState: (cb) => ipcRenderer.on('voice:state', (_e, s) => cb(s)),
  },
  // the shape the kit UI package expects (packages/ui/API.md)
  kit: {
    app: {
      info: async () => { const b = await call('app:boot'); return { version: b.version, platform: b.platform, arch: b.arch, ramGb: 0 }; },
      openExternal: (u) => call('app:open-external', u),
      copyText: (t) => call('app:copy-text', t),
    },
    settings: { get: async () => (await call('app:boot')).settings, set: (patch) => call('settings:set', patch) },
    updates: {
      getState: () => call('updates:get-state'),
      check: () => call('updates:check'),
      onChange: (cb) => { const f = (_e, s) => cb(s); ipcRenderer.on('update-state', f); return () => ipcRenderer.removeListener('update-state', f); },
    },
    report: { collect: async () => { const b = await call('app:boot'); return { version: b.version, channel: b.settings.channel, platform: b.platform, arch: b.arch, ramGb: 0, gameMode: false, recentLog: '' }; } },
  },
});
