// Built by Hari - MIT License
'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('app', {
  getState: () => ipcRenderer.invoke('app:state'),
  setSetting: (key, value) => ipcRenderer.invoke('app:set-setting', key, value),
  setGameMode: (on) => ipcRenderer.invoke('app:game-mode', on),
  openAboutLink: () => ipcRenderer.invoke('app:open-about-link'),
  onUpdateReady: (cb) => ipcRenderer.on('update-ready', (_e, info) => cb(info)),
});
