// Built by Hari - MIT License
'use strict';
const path = require('node:path');
const { app, BrowserWindow, ipcMain, Menu, shell } = require('electron');
const { createUpdater } = require('@builtby-hari/updater');
const updateConfig = require('./update-config');
const { createSettings } = require('./settings');

// The About text is fixed on purpose: it is not a setting and cannot be hidden.
const ABOUT = Object.freeze({
  text: 'Built by Hari - MIT License',
  url: 'https://github.com/builtby-hariAI',
});

if (!app.requestSingleInstanceLock()) app.quit(); // one instance, one window

let win = null;
let updater = null;
let settings = null;

function createWindow() {
  win = new BrowserWindow({
    width: 560,
    height: 420,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: true, // hidden/minimised window costs ~nothing
      devTools: !app.isPackaged,  // no devtools in production
      spellcheck: false,
    },
  });
  win.once('ready-to-show', () => win.show());
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.loadFile(path.join(__dirname, 'index.html'));
  win.on('closed', () => { win = null; });
}

function wireIpc() {
  ipcMain.handle('app:state', () => ({
    version: app.getVersion(),
    settings: settings.get(),
    about: ABOUT,
    updateReady: updater ? updater.getReadyVersion() : null,
    channel: updater ? updater.getChannel() : 'latest',
  }));
  ipcMain.handle('app:set-setting', (_e, key, value) => {
    const ok = settings.set(key, value);
    if (ok && key === 'beta' && updater) updater.setBeta(value);
    return ok;
  });
  // Game Mode hook: an app with a real Game Mode calls this instead of a checkbox.
  ipcMain.handle('app:game-mode', (_e, on) => { if (updater) updater.setPaused(!!on); return !!on; });
  ipcMain.handle('app:open-about-link', () => shell.openExternal(ABOUT.url));
}

function startUpdater() {
  const userData = app.getPath('userData');
  if (!updateConfig.publicKey) return; // no embedded key: updates stay off (they must be signed)
  updater = createUpdater({
    ...updateConfig,
    currentVersion: app.getVersion(),
    beta: settings.get().beta,
    logFile: path.join(userData, 'logs', 'updater.log'),
  });
  updater.on('update-ready', (info) => { if (win) win.webContents.send('update-ready', info); });
  if (app.isPackaged) updater.start(); // check on launch and every 6 h; dev runs never update
}

app.whenReady().then(() => {
  if (process.platform !== 'darwin') Menu.setApplicationMenu(null);
  settings = createSettings(path.join(app.getPath('userData'), 'settings.json'));
  wireIpc();
  startUpdater();
  createWindow();
  app.on('activate', () => { if (!win) createWindow(); });
});

app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
