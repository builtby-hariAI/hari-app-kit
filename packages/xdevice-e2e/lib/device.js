// Built by Hari - MIT License
'use strict';
// One simulated device = one Node process running THIS file. It loads the real product modules by path
// (see sources.js) and is driven over IPC by the harness: {id, cmd, args} -> {id, ok, result | error}.
// Transport binding is faked as loopback (127.0.0.1, one port per device) but every code path is the real one.
// Safety: a guard below makes any bind to a non-loopback address (0.0.0.0, ::, a LAN IP) throw, and records every bind.
const net = require('node:net');
const dgram = require('node:dgram');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const binds = [];
const refused = [];
const okHost = (h) => h === '127.0.0.1' || h === '::1' || h === 'localhost';

const origListen = net.Server.prototype.listen;
net.Server.prototype.listen = function listen(...a) {
  let host; let isPath = false;
  if (a[0] && typeof a[0] === 'object') { host = a[0].host; isPath = !!a[0].path; } else if (typeof a[0] === 'string' && !/^\d+$/.test(a[0])) isPath = true; else host = typeof a[1] === 'string' ? a[1] : undefined;
  if (!isPath && !okHost(host)) { refused.push({ api: 'net.listen', host: host === undefined ? '(none: would bind all interfaces)' : host }); throw new Error(`xdevice guard: refusing non-loopback bind (${host})`); }
  this.once('listening', () => { try { binds.push({ api: 'net.listen', ...this.address() }); } catch { /* closed */ } });
  return origListen.apply(this, a);
};
const origBind = dgram.Socket.prototype.bind;
dgram.Socket.prototype.bind = function bind(...a) {
  const host = typeof a[0] === 'object' && a[0] ? a[0].address : (typeof a[1] === 'string' ? a[1] : undefined);
  if (!okHost(host)) { refused.push({ api: 'dgram.bind', host: host === undefined ? '(none)' : host }); throw new Error(`xdevice guard: refusing non-loopback UDP bind (${host})`); }
  return origBind.apply(this, a);
};
const origConnect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function connect(...a) {
  const o = Array.isArray(a[0]) ? a[0][0] : a[0];
  const host = o && typeof o === 'object' ? (o.path ? '127.0.0.1' : o.host) : (typeof a[1] === 'string' ? a[1] : undefined);
  if (host !== undefined && !okHost(host)) { refused.push({ api: 'net.connect', host }); throw new Error(`xdevice guard: refusing non-loopback connect (${host})`); }
  return origConnect.apply(this, a);
};

const { SRC } = require('./sources');
const req = (d, f) => require(path.join(d, f));

const S = { name: process.argv[2] || 'device', kind: process.argv[3] || 'pc', dir: process.argv[4], mail: new Map() };
const mailbox = (k) => { let m = S.mail.get(k); if (!m) { m = {}; m.p = new Promise((r) => { m.r = r; }); S.mail.set(k, m); } return m; };
const wait = (k) => mailbox(k).p.then((v) => { S.mail.delete(k); return v; });
const post = (k, v) => mailbox(k).r(v);
const emit = (evt, data) => process.send({ evt, ...data });
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');

const memFile = () => path.join(S.dir, 'memory.md');
const notesDir = () => path.join(S.dir, 'notes');
let sync = null; let settingsState = {}; let syncProvider = null; let syncWipeAsked = [];
let brain = null; let brainModel = null; let brainClosing = false;
let pcm = null; let link = null; let nearby = null; let nearbyIncoming = [];

const handlers = {
  async ping() { return { pid: process.pid, name: S.name, kind: S.kind }; },
  async binds() { return { binds, refused }; },

  // ---------- sync (HariAI services/sync) ----------
  async syncInit({ port = 0, enabled = true, allowlist, extensions = true, role, hubNames, provider, useLink = false, confirmWipe = 'no', caps } = {}) {
    fs.mkdirSync(notesDir(), { recursive: true });
    const { createSyncService, DEFAULT_ALLOWLIST } = req(SRC.syncDir, 'index.js');
    if (provider) {
      syncProvider = { calls: 0, aborted: 0, tokens: provider.tokens || [`[${provider.name || S.name}] `, 'hub ', 'answer ', 'over ', 'sync'],
        async *stream({ signal }) { syncProvider.calls++; try { for (const t of syncProvider.tokens) { if (provider.delayMs) await new Promise((r) => setTimeout(r, provider.delayMs)); if (signal && signal.aborted) return; yield t; } } finally { if (signal && signal.aborted) syncProvider.aborted++; } } };
    }
    const wipeAsked = []; syncWipeAsked = wipeAsked;
    const opts = {
      dataDir: path.join(S.dir, 'data'), deviceName: S.name, memoryPath: memFile(), notesDir: notesDir(), host: '127.0.0.1', port, enabled, extensions,
      settings: { allowlist: allowlist || DEFAULT_ALLOWLIST, get: () => settingsState, apply: (p) => Object.assign(settingsState, p) },
      confirmWipe: async ({ peerName }) => { wipeAsked.push(peerName); return confirmWipe === 'yes'; },
      gameMode: () => (useLink && link ? link.isOn() : false), advertisedCaps: () => caps || [],
    };
    if (hubNames) opts.hubNames = hubNames;
    if (syncProvider) opts.provider = syncProvider;
    sync = createSyncService(opts);
    if (role) sync.setRole(role);
    return { id: sync.deviceId, name: sync.deviceName, role: sync.role };
  },
  async syncRole() { return sync.role; },
  async syncCaps({ peerId }) { return sync.queryCaps(peerId); },
  async setPeerAddr({ id, host, port }) { sync.store.touchPeer(id, { host, port }); return true; },
  async syncProviderStats() { return syncProvider ? { calls: syncProvider.calls, aborted: syncProvider.aborted } : null; },
  async wipeAsked() { return syncWipeAsked; },
  async askHomeBrain({ peerId, content = 'hello', cancelAfterMs }) {
    const t0 = Date.now(); const events = []; const ac = new AbortController();
    if (cancelAfterMs) setTimeout(() => ac.abort(), cancelAfterMs);
    try {
      const r = await sync.askHomeBrain(peerId, [{ role: 'user', content }], (t) => events.push({ at: Date.now() - t0, text: t }), { signal: ac.signal });
      return { ok: true, text: r.text, stopReason: r.stopReason, events };
    } catch (e) { return { ok: false, error: e.message, events }; }
  },
  async deleteMemoryFact({ fact }) { return sync.deleteMemoryFact(fact); },
  async deleteNoteApi({ rel }) { return sync.deleteNote(rel); },
  async listTrash() { return sync.listTrash(); },
  async restoreNote({ rel, deletedAt }) { try { sync.restoreNote(rel, deletedAt); return true; } catch (e) { return String(e.message); } },
  async unpairFull({ id }) { const r = await sync.unpair(id); const done = await r.done; return { removed: r.removed, wipe: r.wipe, delivered: done }; },
  async setPeerRole({ id, role }) { sync.setPeerRole(id, role); return true; },
  async syncStart() { const p = await sync.start(); return { port: p, id: sync.deviceId }; },
  async syncStop() { await sync.stop(); return true; },
  async syncApi() { return Object.keys(sync).sort(); },
  async pairOpen({ timeoutMs = 20000, peerRole } = {}) {
    S.mail.delete('typed');
    sync.openPairing({
      timeoutMs, peerRole,
      onCode: (sas) => emit('hub-code', { sas }),
      approve: async ({ peerName }) => { emit('approve', { peerName }); return wait('typed'); },
    });
    return true;
  },
  async pairType({ code }) { post('typed', code); return true; },
  async pairWith({ host, port, timeoutMs = 20000, peerRole }) {
    S.mail.delete('prompt');
    return sync.pairWith({ host, port, timeoutMs, peerRole, onCode: (sas) => emit('conn-code', { sas }), promptCode: () => wait('prompt') });
  },
  async pairPrompt({ code }) { post('prompt', code); return true; },
  async syncWith({ peerId, host, port }) { return sync.syncWith(peerId, host ? { host, port } : {}); },
  async listPeers() { return sync.listPeers(); },
  async unpair({ id }) { const r = await sync.unpair(id); return { removed: r.removed, wipe: r.wipe }; },
  async peerRecord({ id }) { return sync.store.getPeer(id); },
  async peerKey({ id }) { const p = sync.store.getPeer(id); return p ? { id: sync.deviceId, pairKey: p.pairKey } : null; }, // for the "paired device turned rogue" scenario only
  async selfId() { return sync.deviceId; },

  // ---------- local data (what the person edits on this device) ----------
  async memAdd({ fact, source = 'owner', date }) {
    const { appendMemory } = req(SRC.localApiDir, 'memory.js');
    appendMemory(memFile(), { fact, source, date: date || new Date().toISOString().slice(0, 10) });
    return true;
  },
  async memDelete({ fact }) {
    if (sync && typeof sync.deleteMemoryFact === 'function') return sync.deleteMemoryFact(fact);
    const cur = fs.existsSync(memFile()) ? fs.readFileSync(memFile(), 'utf8') : '';
    const next = cur.split('\n').filter((l) => !l.includes(fact)).join('\n');
    fs.writeFileSync(memFile(), next);
    return cur !== next;
  },
  async memRead() { return fs.existsSync(memFile()) ? fs.readFileSync(memFile(), 'utf8') : ''; },
  async noteWrite({ rel, text, mtimeMs }) {
    const abs = path.join(notesDir(), ...rel.split('/'));
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, text);
    if (mtimeMs) fs.utimesSync(abs, new Date(mtimeMs), new Date(mtimeMs));
    return true;
  },
  async noteDelete({ rel }) {
    // Product helper if the sync build has one (tombstones), else the plain file delete a person would do.
    if (sync && typeof sync.deleteNote === 'function') { sync.deleteNote(rel); return 'tombstone-api'; }
    fs.unlinkSync(path.join(notesDir(), ...rel.split('/'))); return 'plain-unlink';
  },
  async noteUnlink({ rel }) { fs.unlinkSync(path.join(notesDir(), ...rel.split('/'))); return true; },
  async noteList() {
    const out = {};
    const walk = (d, p = '') => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const rel = p ? p + '/' + e.name : e.name; if (e.isDirectory()) walk(path.join(d, e.name), rel); else out[rel] = fs.readFileSync(path.join(d, e.name), 'utf8'); } };
    if (fs.existsSync(notesDir())) walk(notesDir());
    return out;
  },
  async settingSet({ key, value, updatedAt }) { settingsState[key] = { value, updatedAt: updatedAt || Date.now() }; return true; },
  async settingsGet() { return settingsState; },
  async dirSnapshot() { // every file under this device's dir, for "nothing leaked / nothing wiped" checks
    const out = {};
    const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const f = path.join(d, e.name); if (e.isDirectory()) walk(f); else out[path.relative(S.dir, f).replace(/\\/g, '/')] = sha(fs.readFileSync(f)); } };
    walk(S.dir); return out;
  },

  // ---------- PC Manager (this device acts as the PC): local API + Game Mode engine, fake OS effects ----------
  async pcmStart({ discoveryFolder }) {
    const gm = req(SRC.pcmApiDir, 'gamemode.js'); const lapi = req(SRC.pcmApiDir, 'localapi.js');
    const { createLocalApi } = require(SRC.localApiBase);
    const fx = { unloaded: [], voice: [], closed: [], extras: [] };
    const engine = gm.create({
      stateDir: path.join(S.dir, 'pcm-state'),
      settings: { get: () => ({}), set: () => {} },
      ollama: { ps: async () => ['mock-model:7b'], unload: async (m) => { fx.unloaded.push(m); return true; }, load: async () => true },
      hariai: { voice: async (active) => { fx.voice.push(active); return 'ok'; } },
      listProcesses: async () => [], closeBrowser: async (e) => { fx.closed.push(e); }, browserPath: () => null, launch: () => {},
      extras: async (action) => { fx.extras.push(action); return { ok: true, steps: {} }; }, sleep: async () => {},
    });
    const detectState = { detected: false, reason: null };
    pcm = { fx, detectState, engine };
    const api = lapi.build({ createLocalApi, dataDir: path.join(S.dir, 'pcm-api'), version: '0.0.0-xdevice', discoveryFolder, engine: () => engine, detect: async () => ({ ok: true, ...detectState }), getStats: async () => ({ cpu: 1 }) });
    await api.start();
    pcm.api = api;
    return { port: api.port, tokenPath: api.tokenPath, discoveryPath: api.discoveryPath };
  },
  async pcmFx() { return pcm.fx; },
  async pcmDetect({ detected, reason }) { pcm.detectState.detected = detected; pcm.detectState.reason = reason || null; return true; },
  async pcmStop() { if (pcm) await pcm.api.stop(); pcm = null; return true; },

  // ---------- HariAI's real PC Manager link (electron/pcm.js): how HariAI learns about Game Mode ----------
  async linkStart({ kitDir, pollMs = 100 }) {
    const { PcManagerLink } = require(SRC.linkFile);
    link = new PcManagerLink({ kitDir, dir: path.join(S.dir, 'no-legacy-dir'), ttlMs: 0 });
    link.watch(pollMs);
    return true;
  },
  async linkStatus() { await link.refresh(true); return link.status(); },
  async linkSet({ on }) { return link.set(on); },
  async linkStop() { if (link) link.unwatch(); link = null; return true; },

  // ---------- home brain (HariAI services/brain) with a MOCK model, never Ollama ----------
  async brainStart({ port = 0, tokens, delayMs = 0, modelName, useLink = false }) {
    const { createBrainServer } = req(SRC.brainDir, 'index.js');
    const toks = tokens || [`[${modelName || S.name}] `, 'hello ', 'from ', 'the ', 'mock ', 'brain'];
    brainModel = { name: modelName || `mock-${S.name}`, calls: 0, aborted: 0,
      async *stream({ messages, signal }) { brainModel.calls++; try { for (const t of toks) { if (delayMs) await new Promise((r) => setTimeout(r, delayMs)); if (signal && signal.aborted) return; yield t; } } finally { if (signal && signal.aborted) brainModel.aborted++; } } };
    brainClosing = false;
    brain = createBrainServer({ dataDir: path.join(S.dir, 'brain-data'), model: brainModel, host: '127.0.0.1', port, appOpen: () => !brainClosing,
      gameMode: () => (useLink && link ? link.isOn() : false), chatLimit: { max: 20, windowMs: 60000 } });
    const r = await brain.start();
    return { port: r.port, hosts: r.hosts };
  },
  async brainPairing() { return brain.startPairing(); },
  async brainStats() { return { calls: brainModel.calls, aborted: brainModel.aborted, devices: brain.listDevices() }; },
  async brainUnpair({ id }) { return brain.unpair(id); },
  async brainStop() { if (brain) await brain.stop(); brain = null; return true; },
  async brainAppClosing({ closing }) { brainClosing = closing; return true; },
  // client side (this device asks ANOTHER device's brain)
  async brainPairRemote({ host, port, code, name }) {
    const r = await fetch(`http://${host}:${port}/api/pair`, { method: 'POST', body: JSON.stringify({ code, name: name || S.name }) });
    return { status: r.status, body: await r.json().catch(() => null) };
  },
  async brainAsk({ host, port, token, content = 'hi', timeoutMs = 15000 }) {
    const t0 = Date.now(); const events = [];
    try {
      const r = await fetch(`http://${host}:${port}/api/chat`, { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: JSON.stringify({ messages: [{ role: 'user', content }] }), signal: AbortSignal.timeout(timeoutMs) });
      if (!r.body) return { status: r.status, events };
      const dec = new TextDecoder(); let buf = '';
      for await (const chunk of r.body) {
        buf += dec.decode(chunk, { stream: true });
        let i; while ((i = buf.indexOf('\n')) >= 0) { const line = buf.slice(0, i); buf = buf.slice(i + 1); if (line.trim()) events.push({ at: Date.now() - t0, ...JSON.parse(line) }); }
      }
      return { status: r.status, events, text: events.filter((e) => e.token).map((e) => e.token).join('') };
    } catch (e) { return { status: 0, events, error: String(e.code || (e.cause && e.cause.code) || e.message) }; }
  },

  // ---------- Nearby (kit packages/nearby), LocalSend protocol over HTTPS on loopback ----------
  async nearbyStart({ pin, trustedFingerprints = [], accept = true, port = 0 }) {
    const { createNearby } = require(SRC.nearbyDir);
    nearbyIncoming = [];
    nearby = createNearby({ name: S.name, downloadsDir: path.join(S.dir, 'Nearby-in'), identityDir: path.join(S.dir, 'nearby-id'), multicast: false, tailscale: false,
      psExec: async () => '[]', bindAddresses: ['127.0.0.1'], port, pin: pin === undefined ? false : pin, trustedFingerprints,
      onIncoming: (offer) => { nearbyIncoming.push({ from: offer.from && offer.from.alias, files: offer.files.map((f) => f.name) }); return accept; } });
    const st = await nearby.start();
    return { port: st.port, fingerprint: nearby.fingerprint, pin: nearby.pin };
  },
  async nearbyTrust({ fingerprint }) { nearby.trust(fingerprint); return true; },
  async nearbySend({ host, port, files, pin }) {
    try {
      const peer = await nearby.addPeerByAddress(`${host}:${port}`);
      const list = files.map((f) => (f.path ? f.path : { name: f.name, data: Buffer.from(f.b64, 'base64') }));
      const r = await nearby.send(list, peer, pin === undefined ? {} : { pin });
      return { ok: true, sent: r.sent, skipped: r.skipped };
    } catch (e) { return { ok: false, code: e.code || null, message: e.message }; }
  },
  async nearbyInbox() {
    const d = path.join(S.dir, 'Nearby-in'); const out = {};
    if (fs.existsSync(d)) for (const n of fs.readdirSync(d)) { const f = path.join(d, n); if (fs.statSync(f).isFile()) out[n] = sha(fs.readFileSync(f)); }
    return { files: out, incoming: nearbyIncoming };
  },
  async nearbyStop() { if (nearby) nearby.stop(); nearby = null; return true; },

  // ---------- settings (HariAI electron/settings.js) ----------
  async settingsStoreExport() { const { SettingsStore } = require(SRC.settingsFile); return new SettingsStore(path.join(S.dir, 'settings.json')).get(); },
  async settingsStoreImport({ json }) {
    const { SettingsStore } = require(SRC.settingsFile);
    const st = new SettingsStore(path.join(S.dir, 'settings.json'));
    return st.set(JSON.parse(json));
  },
  async settingsStoreFile() { try { return fs.readFileSync(path.join(S.dir, 'settings.json'), 'utf8'); } catch { return null; } },

  async shutdown() { setTimeout(() => process.exit(0), 20); return true; },
};

process.on('message', async (m) => {
  if (!m || m.id === undefined) return;
  try {
    const h = handlers[m.cmd];
    if (!h) throw new Error('unknown command ' + m.cmd);
    process.send({ id: m.id, ok: true, result: await h(m.args || {}) });
  } catch (e) { process.send({ id: m.id, ok: false, error: { message: String(e && e.message || e), code: e && e.code, stack: String(e && e.stack || '').split('\n').slice(0, 4).join('\n') } }); }
});
process.on('uncaughtException', (e) => { try { emit('crash', { message: String(e && e.stack || e) }); } catch { /* parent gone */ } });
process.on('unhandledRejection', (e) => { try { emit('crash', { message: 'unhandledRejection: ' + String(e && e.stack || e) }); } catch { /* parent gone */ } });
process.send({ evt: 'ready', pid: process.pid });
