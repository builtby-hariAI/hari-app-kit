// Built by Hari - MIT License
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { app, BrowserWindow, ipcMain, Menu, shell, dialog } = require('electron');
const { createUpdater, createUpdatesApi } = require('@builtbyhari/updater');
const { createLocalApi } = require('@builtbyhari/local-api-base');
const { writeJson, readJson, acquireLock } = require('@builtbyhari/persist');
const updateConfig = require('./update-config');
const { createRouter } = require('./core/router');
const { createClaudeCliProvider } = require('./core/providers/claude-cli');
const { createLocalModelProvider } = require('./core/providers/local-model');
const { createHubProvider } = require('./core/providers/hub');
const { createMemory } = require('./core/memory');
const { createTools } = require('./core/tools');
const { timeTool, notesTool, openUrlTool } = require('./core/tools-builtin');
const { loadPersonality } = require('./core/personality');
const { createAssistant } = require('./core/assistant');
const { createVoice } = require('./core/voice');

// RENAME ME: see docs/BUILD-YOUR-OWN.md. APP_NAME also names the data folder, so change it before you have real data.
const APP_NAME = 'My Assistant';
const REPO = 'builtby-hariAI/hari-app-kit';
const ABOUT = Object.freeze({ text: 'Built by Hari - MIT License', url: 'https://github.com/builtby-hariAI' });

// Settings the Settings page may change. Anything else is dropped.
const DEFAULTS = {
  name: '', theme: 'system', showBuiltByHari: true, channel: 'stable', firstRunDone: false,
  brainOrder: ['claude-cli', 'local', 'hub'], claudeTimeoutSec: 120,
};

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) app.quit();

let win = null; let updater = null; let updatesApi = null; let localApi = null; let release = null;
let settings = { ...DEFAULTS };
let dataDir; let settingsFile; let personalityFile;
let router; let memory; let tools; let assistant; let voice;

const normalize = (s) => {
  const o = { ...DEFAULTS, ...(s || {}) };
  if (!['light', 'dark', 'system'].includes(o.theme)) o.theme = 'system';
  if (!['stable', 'beta'].includes(o.channel)) o.channel = 'stable';
  o.name = String(o.name || '').slice(0, 40);
  o.showBuiltByHari = o.showBuiltByHari !== false;
  o.firstRunDone = o.firstRunDone === true;
  o.brainOrder = Array.isArray(o.brainOrder) ? o.brainOrder.filter((x) => ['claude-cli', 'local', 'hub'].includes(x)) : DEFAULTS.brainOrder;
  o.claudeTimeoutSec = Math.min(600, Math.max(10, Number(o.claudeTimeoutSec) || 120));
  return o;
};

async function loadSettings() {
  try { settings = normalize((await readJson(settingsFile)).data); } catch { settings = normalize({}); }
}

// Plug your own engines in here (nothing is bundled): stt, tts (press/hold to talk only). See src/core/voice.js.
function buildVoice() {
  return createVoice({
    onText: async (text) => { if (win) win.webContents.send('voice:text', text); },
    onState: (s) => { if (win) win.webContents.send('voice:state', s); },
  });
}

function buildAssistant() {
  const claude = createClaudeCliProvider({ timeoutMs: settings.claudeTimeoutSec * 1000 });
  // Local model and hub are stubs: give them a generate()/send() function to switch them on.
  router = createRouter({ providers: [claude, createLocalModelProvider(), createHubProvider()], order: settings.brainOrder });
  memory = createMemory({ file: path.join(dataDir, 'memory.json') });
  tools = createTools();
  tools.register(timeTool());
  tools.register(notesTool({ file: path.join(dataDir, 'notes.json') }));
  tools.register(openUrlTool({ open: (u) => shell.openExternal(u) }));
  assistant = createAssistant({ router, memory, tools, getPersonality: () => loadPersonality(personalityFile) });
  voice = buildVoice();
}

// Confirmation is a native dialog from the main process, so a page can never answer "yes" for you.
async function confirmDialog({ description }) {
  const r = await dialog.showMessageBox(win, { type: 'question', buttons: ['Yes', 'No'], defaultId: 1, cancelId: 1, title: 'Please confirm', message: description });
  return r.response === 0;
}

function createWindow() {
  win = new BrowserWindow({
    width: 760, height: 640, show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      sandbox: true, contextIsolation: true, nodeIntegration: false,
      backgroundThrottling: true, devTools: !app.isPackaged, spellcheck: false,
    },
  });
  win.once('ready-to-show', () => win.show());
  win.webContents.setWindowOpenHandler(({ url }) => { if (url.startsWith('https://github.com/' + REPO)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.loadFile(path.join(__dirname, 'index.html'));
  win.on('closed', () => { win = null; });
}

function wireIpc() {
  const str = (v, max = 4000) => (typeof v === 'string' ? v.slice(0, max) : '');
  ipcMain.handle('app:boot', () => ({
    appName: APP_NAME, repo: REPO, about: ABOUT, version: app.getVersion(), platform: process.platform, arch: process.arch,
    settings, brains: router.ids(), tools: tools.list(), voice: voice.available(), personalityFile,
  }));
  ipcMain.handle('settings:set', async (_e, patch) => {
    if (!patch || typeof patch !== 'object') return settings;
    settings = normalize({ ...settings, ...patch });
    await writeJson(settingsFile, settings);
    router.setOrder(settings.brainOrder);
    if (updater && 'channel' in patch) updater.setChannel(settings.channel);
    return settings;
  });
  ipcMain.handle('chat:send', async (_e, text) => {
    try { return { ok: true, ...(await assistant.handle(str(text), { confirm: confirmDialog })) }; }
    catch (e) { return { ok: false, error: e.message }; }
  });
  ipcMain.handle('chat:undo', async () => tools.undo());
  ipcMain.handle('memory:list', async () => ({ saved: await memory.list(), pending: memory.listPending() }));
  ipcMain.handle('memory:confirm', async (_e, id) => memory.confirm(str(id, 32)));
  ipcMain.handle('memory:reject', (_e, id) => memory.reject(str(id, 32)));
  ipcMain.handle('memory:forget', (_e, id) => memory.forget(str(id, 32)));
  ipcMain.handle('personality:open', async () => {
    if (!fs.existsSync(personalityFile)) fs.copyFileSync(path.join(__dirname, '..', 'personality.example.md'), personalityFile);
    return shell.openPath(personalityFile); // opens in the user's own editor
  });
  ipcMain.handle('voice:press', () => voice.press());
  ipcMain.handle('voice:release', () => voice.release());
  ipcMain.handle('app:open-external', (_e, url) => {
    if (typeof url === 'string' && url.startsWith('https://github.com/' + REPO)) return shell.openExternal(url);
    if (url === ABOUT.url) return shell.openExternal(url);
  });
  ipcMain.handle('app:copy-text', (_e, text) => require('electron').clipboard.writeText(str(text)));
  ipcMain.handle('updates:get-state', () => (updatesApi ? updatesApi.getState() : { state: 'idle', paused: false }));
  ipcMain.handle('updates:check', () => (updatesApi ? updatesApi.check() : undefined));
}

function startUpdater() {
  if (!updateConfig.publicKey) return; // no embedded key: updates stay off (they must be signed)
  updater = createUpdater({ ...updateConfig, currentVersion: app.getVersion(), beta: settings.channel === 'beta', logFile: path.join(dataDir, 'logs', 'updater.log') });
  updater.on('error', (e) => console.warn('update problem:', e && e.message));
  updater.onChange((s) => { if (win) win.webContents.send('update-state', s); });
  updatesApi = createUpdatesApi(updater);
  if (app.isPackaged) updater.start();
}

// Optional loopback API, OFF by default. Turn on with ASSISTANT_LOCAL_API=1. Read-only status only.
async function startLocalApi() {
  if (process.env.ASSISTANT_LOCAL_API !== '1') return;
  localApi = createLocalApi({ appName: 'my-assistant', appVersion: app.getVersion(), dataDir });
  localApi.get('status', () => ({ app: APP_NAME, version: app.getVersion(), brains: router.getOrder() }));
  await localApi.start();
}

if (gotLock) app.whenReady().then(async () => {
  if (process.platform !== 'darwin') Menu.setApplicationMenu(null);
  dataDir = path.join(app.getPath('userData'), 'data');
  fs.mkdirSync(dataDir, { recursive: true });
  settingsFile = path.join(dataDir, 'settings.json');
  personalityFile = path.join(dataDir, 'personality.md'); // you write this file; we never overwrite it
  // One process owns the data folder (persist's lock); the single-instance lock above makes this a formality.
  try { release = await acquireLock(path.join(dataDir, '.lock')); } catch { app.quit(); return; }
  await loadSettings();
  buildAssistant();
  wireIpc();
  startUpdater();
  await startLocalApi().catch((e) => console.warn('local api off:', e.message));
  createWindow();
  app.on('activate', () => { if (!win) createWindow(); });
});

app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
app.on('will-quit', () => { if (release) release.release().catch(() => {}); if (localApi && localApi.stop) localApi.stop(); });
