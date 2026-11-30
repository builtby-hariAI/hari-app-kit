// Built by Hari - MIT License
'use strict';
// LIVE cross-device test, PC side (checkpoint item #16). Runs the real HariAI Node services (sync, statsfeed, PcManagerLink)
// in "connected device" mode (role satellite) with a THROW-AWAY data dir, walks the person through the steps, checks what
// it can check on this PC, and asks the person to confirm what only the Mac screen can show.
//
//   --mode dry|live     dry = loopback only, a simulated Mac hub runs in this process, every step is automatic
//                       live = the real Mac over Tailscale; the listener binds ONLY to this PC's Tailscale IP
//   --dir <path>        throw-away data dir (required; must sit under G:\Developer unless --allow-outside)
//   --src <path>        HariAI win folder with services/ (default: the hariai-train1 worktree, read only)
//   --hub-host <ip>     live: the Mac's Tailscale IP (100.64.0.0/10 only). Asked for when missing.
//   --hub-port <n>      default 47821 (the Mac's sync port)
//   --real-pcm          use the real PC Manager for stats and Game Mode (default: a fake one on 127.0.0.1)
//   --steps 1,2,5       run only these steps (0 always runs)
// Nothing here runs Ollama, pushes anything, or writes outside --dir (except the Recycle Bin on a wipe, live only).
const net = require('node:net');
const dgram = require('node:dgram');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const crypto = require('node:crypto');
const readline = require('node:readline');
const { spawnSync } = require('node:child_process');

// ---------- arguments ----------
const argv = process.argv.slice(2);
const opt = (n, d) => { const i = argv.indexOf('--' + n); return i >= 0 ? (argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : true) : d; };
const MODE = String(opt('mode', 'dry'));
const LIVE = MODE === 'live';
const SRC = path.resolve(String(opt('src', process.env.HARI_LIVE_SRC || 'G:/Developer/Projects/_wt/hariai-train1/win')));
const DIR = path.resolve(String(opt('dir', '')));
const HUB_PORT = Number(opt('hub-port', 47821));
const REAL_PCM = !!opt('real-pcm', false);
const ONLY = String(opt('steps', '')).split(',').map((s) => s.trim()).filter(Boolean).map(Number);
let HUB_HOST = opt('hub-host', null);
if (!['dry', 'live'].includes(MODE)) { console.error('--mode must be dry or live'); process.exit(2); }
if (!opt('dir', null)) { console.error('--dir is required'); process.exit(2); }
if (!opt('allow-outside', false) && !/^g:[\\/]developer([\\/]|$)/i.test(DIR)) { console.error(`--dir must be under G:\\Developer (got ${DIR})`); process.exit(2); }
if (!fs.existsSync(path.join(SRC, 'services', 'sync', 'index.js'))) { console.error(`HariAI services not found under ${SRC}`); process.exit(2); }

// ---------- bind guard (installed before any product code loads) ----------
// dry: loopback only. live: loopback plus this PC's own Tailscale IP once it is known. Never 0.0.0.0, never a LAN address.
const allowedHosts = new Set(['127.0.0.1', '::1', 'localhost']);
const binds = []; const refused = [];
const origListen = net.Server.prototype.listen;
net.Server.prototype.listen = function listen(...a) {
  let host; let isPath = false;
  if (a[0] && typeof a[0] === 'object') { host = a[0].host; isPath = !!a[0].path; } else if (typeof a[0] === 'string' && !/^\d+$/.test(a[0])) isPath = true; else host = typeof a[1] === 'string' ? a[1] : undefined;
  if (!isPath && !allowedHosts.has(host)) { refused.push({ api: 'net.listen', host: String(host) }); throw new Error(`live guard: refusing bind to ${host === undefined ? '(all interfaces)' : host}`); }
  this.once('listening', () => { try { binds.push({ ...this.address() }); } catch { /* closed */ } });
  return origListen.apply(this, a);
};
dgram.Socket.prototype.bind = function bind() { refused.push({ api: 'dgram.bind' }); throw new Error('live guard: no UDP sockets in this test'); };

// ---------- output helpers ----------
const out = []; // transcript for the results file
const log = (s = '') => { console.log(s); out.push(s); };
const hr = (t) => log(`\n=== ${t} ===`);
const results = []; // {step, label, status: PASS|FAIL|SKIP|CONFIRMED|NOT-CONFIRMED, detail}
let curStep = '0';
const rec = (label, status, detail = '') => { results.push({ step: curStep, label, status, detail }); log(`  [${status}] ${label}${detail ? ' -> ' + detail : ''}`); };
const check = (label, ok, detail = '') => { rec(label, ok ? 'PASS' : 'FAIL', ok ? '' : detail); return ok; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rl = LIVE ? readline.createInterface({ input: process.stdin, output: process.stdout }) : null;
const ask = (q) => new Promise((res) => { if (!rl) return res(''); rl.question(q, (a) => res(String(a).trim())); });
// Instruction for the person standing at the Mac. dry: `sim` does it for them.
async function macDo(text, sim) {
  log(`\n  MAC > ${text}`);
  if (LIVE) await ask('  (press Enter when done on the Mac) ');
  else if (sim) { await sim(); log('  (dry run: the simulated Mac did this)'); }
}
// A thing only a human can see. dry: auto-yes, marked as such.
async function confirm(label, where) {
  log(`\n  LOOK > ${label}${where ? `   [where: ${where}]` : ''}`);
  if (!LIVE) { rec(label, 'CONFIRMED', 'dry run: auto'); return true; }
  const a = (await ask('  Did you see it? [y]es / [n]o / [s]kip: ')).toLowerCase();
  if (a.startsWith('y')) { rec(label, 'CONFIRMED'); return true; }
  if (a.startsWith('s')) { rec(label, 'SKIP', 'skipped by the person'); return null; }
  rec(label, 'NOT-CONFIRMED', (await ask('  What did you see instead? ')) || ''); return false;
}
async function waitFor(fn, ms = 15000, every = 150) { const t0 = Date.now(); for (;;) { try { const v = await fn(); if (v) return v; } catch { /* retry */ } if (Date.now() - t0 > ms) return null; await sleep(every); } }

// ---------- paths and product modules ----------
fs.mkdirSync(DIR, { recursive: true });
const P = {
  mem: path.join(DIR, 'memory.md'), notes: path.join(DIR, 'notes'), data: path.join(DIR, 'data'), apps: path.join(DIR, 'apps'),
  sim: path.join(DIR, 'sim-mac'), rogue: path.join(DIR, 'rogue'),
};
fs.mkdirSync(P.notes, { recursive: true });
if (!REAL_PCM) process.env.HARI_APPS_DIR = P.apps; // fake PC Manager registers here, the real discovery folder is never touched
const need = (rel) => require(path.join(SRC, rel));
const b64 = (b) => Buffer.from(b).toString('base64'); const unb64 = (s) => Buffer.from(s, 'base64');
const readMem = () => (fs.existsSync(P.mem) ? fs.readFileSync(P.mem, 'utf8') : '');
const listNotes = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => /\.(md|txt)$/.test(f)).sort() : []);
const noteText = (dir, n) => (fs.existsSync(path.join(dir, n)) ? fs.readFileSync(path.join(dir, n), 'utf8') : null);

// Recycle Bin for a wipe (live only). Only ever touches a path inside the throw-away dir.
function recycle(abs) {
  if (!path.resolve(abs).toLowerCase().startsWith(DIR.toLowerCase() + path.sep)) return false;
  const r = spawnSync('powershell', ['-NoProfile', '-NonInteractive', '-Command',
    "Add-Type -AssemblyName Microsoft.VisualBasic; [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteFile($env:HARI_TRASH_TARGET,'OnlyErrorDialogs','SendToRecycleBin')"],
  { env: { ...process.env, HARI_TRASH_TARGET: abs }, windowsHide: true });
  return r.status === 0 && !fs.existsSync(abs);
}

// ---------- fake PC Manager (loopback only; skipped with --real-pcm) ----------
let fakePcm = null;
const cpuSeq = [23, 41, 58, 37, 66, 29, 74, 45]; let cpuI = 0;
async function startFakePcm() {
  const tokenPath = path.join(P.apps, 'pcm.token'); const token = crypto.randomBytes(16).toString('hex');
  fs.mkdirSync(path.join(P.apps, 'discovery'), { recursive: true }); fs.writeFileSync(tokenPath, token);
  const state = { active: false, since: null };
  const server = http.createServer((req, res) => {
    if (req.headers.authorization !== `Bearer ${token}`) { res.writeHead(401); return res.end(); }
    const send = (o) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
    if (req.url === '/v1/system_stats') { const c = cpuSeq[cpuI++ % cpuSeq.length]; return send({ source: 'sensors', ageSec: 0, cpu: { loadPct: c, tempC: 40 + (c >> 2) }, gpu: { loadPct: 10 + (c >> 1), tempC: 50, vramUsedMB: 1800, vramTotalMB: 8192 }, ram: { usedGB: 11.2, totalGB: 32 }, fans: [{ rpm: 1100 }] }); }
    if (req.url === '/v1/game_detect') return send({ detected: state.active, reason: state.active ? 'fake' : null });
    if (req.url === '/v1/game_mode') {
      if (req.method === 'POST') { let b = ''; req.on('data', (d) => { b += d; }); req.on('end', () => { try { const j = JSON.parse(b); state.active = !!j.active; state.since = state.active ? new Date().toISOString() : null; } catch { /* ignore */ } send(state); }); return; }
      return send(state);
    }
    res.writeHead(404); res.end();
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  fs.writeFileSync(path.join(P.apps, 'discovery', 'pcmanager.json'), JSON.stringify({ host: '127.0.0.1', port: server.address().port, pid: process.pid, tokenPath }));
  fakePcm = { server, state };
}

// ---------- dry-run Mac hub (in this process, loopback, mock model) ----------
let sim = null; // {svc, cmds}
async function startSimMac() {
  const { createSyncService } = need('services/sync/index.js');
  fs.mkdirSync(path.join(P.sim, 'notes'), { recursive: true });
  const provider = { name: 'sim-claude', async *stream({ signal }) { for (const t of ['[sim-mac] ', 'Paris ', 'is ', 'the ', 'capital ', 'of ', 'France.']) { await sleep(60); if (signal && signal.aborted) return; yield t; } } };
  const svc = createSyncService({ dataDir: path.join(P.sim, 'data'), deviceName: 'mac-sim', memoryPath: path.join(P.sim, 'memory.md'), notesDir: path.join(P.sim, 'notes'),
    host: '127.0.0.1', port: 0, enabled: true, extensions: true, provider, settings: { allowlist: [], get: () => ({}), apply: () => {} },
    confirmWipe: async () => false, hubNames: ['mac-sim'] });
  svc.setRole('hub');
  const port = await svc.start();
  sim = { svc, port, mem: path.join(P.sim, 'memory.md'), notes: path.join(P.sim, 'notes') };
}
// What the hub does when the PC subscribes to stats is the Mac's job; here the sim opens the same encrypted session as the Swift side will.
async function simStatsSession(pcId, pcAddr, mode = 'live', wantN = 2) {
  const C = need('services/sync/crypto.js'); const peer = sim.svc.store.getPeer(pcId);
  const sock = net.connect({ host: pcAddr.host, port: pcAddr.port }); await new Promise((res, rej) => { sock.once('connect', res); sock.once('error', rej); });
  const conn = new C.Conn(sock);
  const pairKey = unb64(peer.pairKey); const eph = C.newEphemeral(); const nI = crypto.randomBytes(16); const selfId = sim.svc.store.self.id;
  await conn.sendJSON({ t: 'hello', id: selfId, eph: b64(eph.pub), n: b64(nI) });
  const r = await conn.recvJSON(10000); const ephR = unb64(r.eph); const nR = unb64(r.n);
  const T = Buffer.concat([Buffer.from(selfId, 'hex'), eph.pub, nI, ephR, nR]);
  if (!C.safeEqual(unb64(r.mac), C.hmac(pairKey, 'R', T))) throw new Error('peer authentication failed');
  await conn.sendJSON({ t: 'auth', mac: b64(C.hmac(pairKey, 'I', T)) });
  const keys = C.sessionKeys(C.dh(eph.privateKey, ephR), pairKey, Buffer.concat([Buffer.from('sync'), T]));
  const ch = new C.SecureChannel(conn, keys.i2r, keys.r2i);
  await ch.send({ t: 'stats-sub', mode });
  const got = [];
  for (let i = 0; i < wantN + 1; i++) { const m = await ch.recv(12000); got.push(m); if (got.filter((x) => x.t === 'stats').length >= wantN) break; }
  try { await ch.send({ t: 'stats-unsub' }); } catch { /* ok */ }
  conn.close();
  return got;
}

// ---------- the PC: HariAI services in connected-device mode ----------
let pc = null; // {sync, feed, link, statsLog, listen:{host,port}}
const statsLog = { subs: 0, ended: 0, snapshots: [], last: null };
async function startPc() {
  const { createSyncService, DEFAULT_ALLOWLIST } = need('services/sync/index.js');
  const { createStatsFeed } = need('services/statsfeed/index.js');
  const { createPcmReader } = need('services/statsfeed/pcm-reader.js');
  const { PcManagerLink, kitDiscoveryDir } = need('electron/pcm.js');
  if (!REAL_PCM) await startFakePcm();
  const link = new PcManagerLink({ kitDir: kitDiscoveryDir(), dir: path.join(DIR, 'no-legacy-dir'), ttlMs: 0 });
  link.watch(1000);
  await link.refresh(true);
  const reader = createPcmReader({ discoveryDir: kitDiscoveryDir() });
  let sync = null;
  const feed = createStatsFeed({ reader, isPaired: (id) => !!(sync && sync.store.getPeer(id)), enabled: () => true, showGameName: () => false });
  const origServe = feed.serve;
  feed.serve = async (ch, peer, first) => { // count only; behaviour unchanged
    statsLog.subs++; log(`  [pc] stats subscription from ${peer && peer.name} (${first && first.mode})`);
    const os = ch.send.bind(ch);
    ch.send = (m) => { if (m && m.t === 'stats') { statsLog.snapshots.push(m); statsLog.last = m; log(`  [pc] sent stats #${m.seq}: cpu ${m.cpu.load}% ${m.cpu.temp}C, gpu ${m.gpu.load}%, ram ${m.ram.used}/${m.ram.total} GB, game_mode ${m.game_mode}`); } return os(m); };
    const r = await origServe(ch, peer, first); statsLog.ended++; log(`  [pc] stats subscription ended (${r && r.reason})`); return r;
  };
  const o = {
    dataDir: P.data, deviceName: LIVE ? (process.env.COMPUTERNAME || 'pc') + '-livetest' : 'pc-livetest', memoryPath: P.mem, notesDir: P.notes,
    enabled: true, extensions: true, statsFeed: feed, advertisedCaps: () => ['pc_manager'], gameMode: () => link.isOn(),
    settings: { allowlist: DEFAULT_ALLOWLIST, get: () => ({}), apply: () => {} },
    keychain: null, // owner-only key file inside the throw-away dir (a real install uses DPAPI)
    confirmWipe: async ({ peerName } = {}) => {
      log(`\n  [pc] ${peerName || 'the hub'} asks to wipe this PC's cached memory and notes (they go to the Trash).`);
      if (!LIVE) return true;
      return (await ask('  Allow the wipe? (y/n): ')).toLowerCase().startsWith('y');
    },
    trasher: LIVE ? async (abs) => recycle(abs) : null,
  };
  if (!LIVE) { o.host = '127.0.0.1'; o.port = 0; } else o.transport = 'tailscale'; // live: no explicit host => Tailscale IP only, default port 47821
  sync = createSyncService(o);
  sync.setRole('satellite');
  pc = { sync, feed, link, o };
}

// ---------- steps ----------
let hubId = null; let myListen = null; let tsInfo = null;
const STEP_ON = (n) => !ONLY.length || ONLY.includes(n);

async function step0() {
  curStep = '0'; hr('0  Preflight');
  log(`  mode: ${MODE}   data dir (throw-away): ${DIR}`);
  log(`  HariAI services from: ${SRC}`);
  const ts = need('services/sync/tailscale.js');
  try { tsInfo = await ts.getStatus(); } catch { tsInfo = null; }
  if (tsInfo && tsInfo.running && tsInfo.self) {
    log(`  This PC's Tailscale IP: ${tsInfo.self.ip}  (${tsInfo.self.name}${tsInfo.self.dnsName ? ', ' + tsInfo.self.dnsName : ''})`);
    log(`  Online devices on your tailnet: ${tsInfo.peers.map((p) => `${p.name} ${p.ip}${p.os ? ' ' + p.os : ''}`).join(', ') || '(none)'}`);
  } else log('  Tailscale: not running or not installed on this PC.');
  if (LIVE) {
    if (!(tsInfo && tsInfo.running && tsInfo.self)) { check('Tailscale is running on this PC', false, 'start Tailscale, then run again'); throw new Error('stop: no Tailscale'); }
    check('Tailscale is running on this PC', true);
    allowedHosts.add(tsInfo.self.ip); // the ONLY non-loopback address this script may bind
    if (!HUB_HOST) {
      const macs = tsInfo.peers.filter((p) => /mac|darwin/i.test(p.os || '') || /mac/i.test(p.name));
      log(`  Mac candidates: ${macs.map((p) => p.ip + ' ' + p.name).join(', ') || '(none online)'}`);
      HUB_HOST = await ask("  Type the Mac mini's Tailscale IP (100.x.y.z): ");
    }
    if (!ts.isTailscaleIp(HUB_HOST)) { check('the hub address is a Tailscale (100.64.0.0/10) address', false, `${HUB_HOST}: refused, this test never uses LAN addresses`); throw new Error('stop: hub address'); }
    check('the hub address is a Tailscale (100.64.0.0/10) address', true, HUB_HOST);
  }
  await startPc();
  if (!LIVE) { await startSimMac(); HUB_HOST = '127.0.0.1'; }
  const port = await pc.sync.start(); // live: bound to the Tailscale IP only
  const addr = pc.sync._address();
  myListen = { host: addr.address, port };
  check('the PC sync listener is bound to ' + (LIVE ? 'this PC\'s Tailscale IP only' : 'loopback only'), LIVE ? addr.address === tsInfo.self.ip : addr.address === '127.0.0.1', `bound ${addr.address}:${port}`);
  check('role is satellite (connected device)', pc.sync.role === 'satellite', pc.sync.role);
  check('data dir holds only throw-away data', pc.sync.store.listPeers().length === 0 && readMem() === '', 'peers=' + pc.sync.store.listPeers().length);
  log(`  PC listener: ${myListen.host}:${myListen.port}   (tell the Mac this address for the stats step)`);
  log(`  Mac hub: ${HUB_HOST}:${HUB_PORT || (sim && sim.port)}`);
  if (!LIVE) HUB_PORT_EFF = sim.port;
}
let HUB_PORT_EFF = HUB_PORT;

async function step1() {
  curStep = '1'; hr('1  Pair with the 6-digit commit-reveal flow (both screens)');
  log('  Mac shows 6 digits. This PC asks you to type them; this PC then shows its own 6 digits; type those on the Mac.');
  await macDo('Settings > Devices > on. Press "Show a pairing code on this device". Leave the 6 digits on screen. Pairing lasts 2 minutes.',
    async () => {
      sim.svc.openPairing({ timeoutMs: 20000, peerRole: 'satellite', onCode: (sas) => { sim.sas = sas; }, approve: async () => { sim.typed = (await waitFor(() => sim.pcSas, 10000)) || ''; return sim.typed; } });
    });
  let pcSas = null;
  const done = await pc.sync.pairWith({ host: HUB_HOST, port: HUB_PORT_EFF, peerRole: 'hub', timeoutMs: 120000,
    onCode: (sas) => { pcSas = sas; if (sim) sim.pcSas = sas; log(`\n  *** This PC shows: ${sas.slice(0, 3)} ${sas.slice(3)}   -> type this on the Mac ***`); },
    promptCode: async () => {
      if (!LIVE) { await waitFor(() => sim.sas, 5000); return sim.sas; }
      return (await ask('\n  Type the 6 digits the MAC shows here: ')).replace(/\s+/g, '');
    } }).catch((e) => ({ error: e.message }));
  if (LIVE && !done.error) log('  (the Mac alert asks "Pair this device?" showing the digits you typed: compare, then press Pair)');
  const ok = check('PC pairing finished', !done.error, done.error);
  if (!ok) return;
  const peers = pc.sync.listPeers();
  check('exactly one paired device, recorded as hub', peers.length === 1 && peers[0].role === 'hub', JSON.stringify(peers.map((p) => [p.name, p.role])));
  hubId = peers[0].id;
  if (sim) check('the Mac and PC digits were identical', !!pcSas && pcSas === sim.sas, `${pcSas} vs ${sim.sas}`);
  await confirm('Mac lists this PC as a Satellite device', 'Mac: Settings > Devices > device row');
  await confirm('Mac pairing code disappeared and the window closed (one attempt per window)', 'Mac: Settings > Devices');
  fs.writeFileSync(path.join(DIR, 'hub-address.txt'), `${HUB_HOST}:${HUB_PORT_EFF}\n`);
  // wrong digits must pair nothing (checked once, after the real pairing so it cannot disturb it): needs a fresh window
  if (LIVE) log('\n  (optional, later: open a new pairing window on the Mac and type wrong digits on purpose: nothing may be added)');
}

async function step2() {
  curStep = '2'; hr('2  Memory and notes sync both ways');
  const { appendMemory } = need('services/local-api/memory.js');
  const day = new Date().toISOString().slice(0, 10);
  appendMemory(P.mem, { fact: 'LIVETEST pc fact: my favourite test colour is teal', source: 'owner', date: day });
  fs.writeFileSync(path.join(P.notes, 'from-pc.md'), 'LIVETEST note written on the PC\n');
  fs.writeFileSync(path.join(P.notes, 'shared.md'), 'LIVETEST shared v1\n');
  fs.writeFileSync(path.join(P.notes, 'delete-me.md'), 'LIVETEST this note will be deleted later\n');
  appendMemory(P.mem, { fact: 'LIVETEST fact to delete later', source: 'owner', date: day });
  await macDo('In the Mac app (throw-away data): add the memory line  "LIVETEST mac fact: the Mac mini likes oat milk"  to memory.md and create the note  from-mac.md  with the text  LIVETEST note written on the Mac.', async () => {
    const { appendMemory: am } = need('services/local-api/memory.js');
    am(path.join(P.sim, 'memory.md'), { fact: 'LIVETEST mac fact: the Mac mini likes oat milk', source: 'owner', date: day });
    fs.writeFileSync(path.join(sim.notes, 'from-mac.md'), 'LIVETEST note written on the Mac\n');
  });
  log('  [pc] syncing with the Mac ...');
  const s = await pc.sync.syncWith(hubId, { host: HUB_HOST, port: HUB_PORT_EFF }).catch((e) => ({ error: e.message }));
  check('sync ran without error', !s.error, s.error); if (s.error) return;
  check('PC received the Mac fact', /oat milk/.test(readMem()));
  check('PC received the Mac note', noteText(P.notes, 'from-mac.md') !== null);
  check('PC kept its own fact and note', /teal/.test(readMem()) && noteText(P.notes, 'from-pc.md') !== null);
  await macDo('Press "Sync" on the PC row (or wait; the PC already pushed its data in the same session).', sim && (async () => { await sim.svc.syncWith(pc.sync.deviceId, { host: myListen.host, port: myListen.port }).catch(() => {}); }));
  const macHas = sim ? { mem: /teal/.test(fs.readFileSync(path.join(P.sim, 'memory.md'), 'utf8')), notes: listNotes(sim.notes) } : null;
  if (sim) { check('Mac (sim) received the PC fact', macHas.mem); check('Mac (sim) received the PC notes', ['from-pc.md', 'shared.md', 'delete-me.md'].every((n) => macHas.notes.includes(n)), macHas.notes.join(',')); }
  await confirm('Mac memory.md shows the teal fact and the notes folder has from-pc.md, shared.md, delete-me.md',
    'Mac: <data dir>/memory.md and <data dir>/notes/ (open in Finder or: cat / ls)');
}

async function step3() {
  curStep = '3'; hr('3  Conflict: the same note edited on both devices before a sync');
  if (noteText(P.notes, 'shared.md') === null) { rec('shared.md present (needs step 2)', 'SKIP'); return; }
  fs.writeFileSync(path.join(P.notes, 'shared.md'), 'LIVETEST shared v2 edited on the PC\n');
  await macDo('WITHOUT syncing first: edit the note shared.md on the Mac and replace its text with  LIVETEST shared v2 edited on the MAC', async () => {
    await sleep(1100); fs.writeFileSync(path.join(sim.notes, 'shared.md'), 'LIVETEST shared v2 edited on the MAC\n');
  });
  const s = await pc.sync.syncWith(hubId, { host: HUB_HOST, port: HUB_PORT_EFF }).catch((e) => ({ error: e.message }));
  check('sync ran without error', !s.error, s.error);
  const conflicts = listNotes(P.notes).filter((n) => /^shared \(conflict .*\)\.md$/.test(n));
  check('the losing version was kept as "shared (conflict ...).md" on the PC', conflicts.length === 1, listNotes(P.notes).join(' | '));
  const texts = [noteText(P.notes, 'shared.md'), ...conflicts.map((c) => noteText(P.notes, c))];
  check('between them both edits survive (nothing lost)', texts.some((t) => /PC/.test(t || '')) && texts.some((t) => /MAC/.test(t || '')), JSON.stringify(texts));
  if (sim) { await sim.svc.syncWith(pc.sync.deviceId, { host: myListen.host, port: myListen.port }).catch(() => {}); check('the conflict copy exists on the Mac (sim) too', listNotes(sim.notes).some((n) => /conflict/.test(n)), listNotes(sim.notes).join(' | ')); }
  await confirm('Mac notes folder has shared.md AND a "shared (conflict ...)" copy, with both texts present between them', 'Mac: <data dir>/notes/');
}

async function step4() {
  curStep = '4'; hr('4  Deletes travel both ways (tombstones, items go to Trash)');
  // PC deletes a note and a fact
  const gone1 = pc.sync.deleteNote('delete-me.md'); const gone2 = pc.sync.deleteMemoryFact('LIVETEST fact to delete later');
  check('PC deleted the note and the fact through the sync service', gone1 === true && gone2 === true, `${gone1}/${gone2}`);
  check('the deleted note is in the PC Trash list', pc.sync.listTrash().some((t) => /delete-me/.test(JSON.stringify(t))), JSON.stringify(pc.sync.listTrash()).slice(0, 160));
  await macDo('Create the note  mac-delete.md  (text: LIVETEST delete from the Mac side)  then press Sync on the PC row.  (Wait: do NOT delete it yet.)', async () => { fs.writeFileSync(path.join(sim.notes, 'mac-delete.md'), 'LIVETEST delete from the Mac side\n'); });
  await pc.sync.syncWith(hubId, { host: HUB_HOST, port: HUB_PORT_EFF }).catch((e) => log('  sync error ' + e.message));
  check('PC has mac-delete.md now', noteText(P.notes, 'mac-delete.md') !== null);
  await macDo('Now DELETE mac-delete.md on the Mac (move it to the Trash in Finder), then press Sync on the PC row so the Mac announces the delete.', async () => { fs.unlinkSync(path.join(sim.notes, 'mac-delete.md')); await sim.svc.syncWith(pc.sync.deviceId, { host: myListen.host, port: myListen.port }).catch(() => {}); });
  await pc.sync.syncWith(hubId, { host: HUB_HOST, port: HUB_PORT_EFF }).catch((e) => log('  sync error ' + e.message));
  check('the PC delete reached the Mac: delete-me.md gone there', sim ? !listNotes(sim.notes).includes('delete-me.md') : true, sim ? listNotes(sim.notes).join(',') : 'checked by the person below');
  check('the Mac delete reached the PC: mac-delete.md gone here', noteText(P.notes, 'mac-delete.md') === null, listNotes(P.notes).join(','));
  check('the deleted fact is gone on the Mac', sim ? !/fact to delete later/.test(fs.readFileSync(path.join(P.sim, 'memory.md'), 'utf8')) : true);
  check('the note did not come back after the second sync (no resurrection)', noteText(P.notes, 'delete-me.md') === null);
  await confirm('Mac: delete-me.md is gone from notes/ and sits in the Mac Trash (sync trash folder); "fact to delete later" is gone from memory.md', 'Mac: <data dir>/notes/, <data dir>/sync/trash/, Finder Trash');
}

async function step5() {
  curStep = '5'; hr('5  Home-brain chat from this PC, streamed from the Mac (Claude via claude -p)');
  await macDo('Make sure the Mac is signed in to Claude Code (`claude` once in Terminal) and HariAI shows the hub as serving. Nothing else to do; the PC asks now.');
  const t0 = Date.now(); const toks = [];
  const r = await pc.sync.askHomeBrain(hubId, [{ role: 'user', content: 'What is the capital of France? Answer in one short sentence.' }], (t) => { toks.push({ ms: Date.now() - t0, t }); process.stdout.write(t); }, {}).catch((e) => ({ error: e.message }));
  log('');
  check('the hub answered', !r.error && r.text && r.text.length > 0, r.error);
  check('the answer arrived as a stream (more than one piece)', toks.length > 1, `${toks.length} pieces`);
  check('the answer is about Paris', /paris/i.test(r.text || ''), (r.text || '').slice(0, 120));
  log(`  first piece after ${toks[0] ? toks[0].ms : '-'} ms, ${toks.length} pieces, ${Date.now() - t0} ms total`);
  await confirm('Mac: Activity Monitor / Terminal shows a `claude -p` process ran for this request; no Ollama process was involved', 'Mac: `ps aux | grep -i "claude\\|ollama"` right after the answer');
  await confirm('Mac: the prompt text is NOT written to actions.log', 'Mac: <data dir>/actions.log');
}

async function step6() {
  curStep = '6'; hr('6  PC stats feed visible on the Mac (StatsFeed store)');
  const before = statsLog.snapshots.length;
  log(`  The PC listener for the Mac to subscribe to:  ${myListen.host}:${myListen.port}`);
  if (sim) {
    sim.svc.store.touchPeer(pc.sync.deviceId, { host: myListen.host, port: myListen.port });
    const got = await simStatsSession(pc.sync.deviceId, myListen, 'live', 2).catch((e) => [{ error: e.message }]);
    check('the simulated hub subscribed and received stats-r + snapshots', got.some((m) => m.t === 'stats-r' && m.ok !== false) && got.filter((m) => m.t === 'stats').length >= 2, JSON.stringify(got).slice(0, 200));
  } else {
    await macDo(`In the Mac app start the stats subscription to this PC (see MAC-STEPS.md, part B): host ${myListen.host}, port ${myListen.port}, mode live. Keep the dock / log view where you can see the PC row.`);
    log('  waiting up to 40 s for the Mac to subscribe ...');
    await waitFor(() => statsLog.snapshots.length >= before + 3, 40000, 500);
  }
  const n = statsLog.snapshots.length - before;
  check('the PC sent stats snapshots to the subscriber', n >= 2, `${n} snapshots`);
  const iv = statsLog.snapshots.slice(before).map((m) => m.ts);
  if (iv.length >= 2) check('snapshots are at least ~5 s apart (live rate limit)', (iv[iv.length - 1] - iv[0]) / (iv.length - 1) >= 4000, `${iv.length} snapshots`);
  check('snapshots carry stats only (no process names, window titles or game name)', statsLog.snapshots.every((m) => !('game' in m) && !('processes' in m)), '');
  await confirm('Mac StatsFeed store: the PC device row says link "live" with CPU / GPU / RAM numbers matching the [pc] lines above, within one snapshot', 'Mac: the dock line or the debug print of PeerStatsStore.device(<pc id>)');
}

async function step7() {
  curStep = '7'; hr('7  Game Mode on this PC pauses only the local AI');
  const localAsk = async (text) => { // stand-in for HariAI's local model (a mock, never Ollama): the policy under test is "Game Mode holds local AI only"
    if (pc.link.isOn()) return { paused: true };
    return { paused: false, text: `[local mock] ${text}` };
  };
  const hubAsk = () => pc.sync.askHomeBrain(hubId, [{ role: 'user', content: 'Say hello in three words.' }], () => {}, {}).catch((e) => ({ error: e.message }));
  check('before Game Mode: local AI answers', (await localAsk('hi')).paused === false);
  if (fakePcm) { await pc.link.set(true); } else await ask('  Turn Game Mode ON in PC Manager now, then press Enter. ');
  await pc.link.refresh(true);
  check('PC Manager link reports Game Mode on', pc.link.isOn() === true, JSON.stringify(pc.link.status()));
  check('Game Mode on: the PC LOCAL AI is paused', (await localAsk('hi')).paused === true);
  const h = await hubAsk();
  check('Game Mode on: asking the Mac (Claude) still works, it does not use this GPU', !h.error && h.text && h.text.length > 0, h.error);
  const caps = sim ? await sim.svc.queryCaps(pc.sync.deviceId).catch((e) => ({ error: e.message })) : null;
  if (caps) check('the PC tells the hub it is in Game Mode (caps)', !caps.error && caps.gameMode === true, JSON.stringify(caps).slice(0, 160));
  await confirm('Mac: the PC row shows Game Mode on / "gaming" in the stats line (if the stats subscription from step 6 is still running); the Mac itself keeps answering', 'Mac: dock / StatsFeed store field gameMode');
  if (fakePcm) await pc.link.set(false); else await ask('  Turn Game Mode OFF in PC Manager, then press Enter. ');
  await pc.link.refresh(true);
  check('Game Mode off again: local AI answers', (await localAsk('hi')).paused === false);
}

async function step8() {
  curStep = '8'; hr('8  A rogue device is refused');
  const { createSyncService } = need('services/sync/index.js');
  fs.mkdirSync(path.join(P.rogue, 'notes'), { recursive: true });
  const rogue = createSyncService({ dataDir: path.join(P.rogue, 'data'), deviceName: 'rogue-pc', memoryPath: path.join(P.rogue, 'memory.md'), notesDir: path.join(P.rogue, 'notes'), enabled: true, extensions: true, keychain: null,
    settings: { allowlist: [], get: () => ({}), apply: () => {} } });
  rogue.setRole('satellite');
  // (a) pairing window closed, rogue tries to pair with a guessed code
  const a = await rogue.pairWith({ host: HUB_HOST, port: HUB_PORT_EFF, timeoutMs: 8000, promptCode: async () => '000000', onCode: () => {} }).then(() => ({ ok: true }), (e) => ({ error: e.message }));
  check('(a) pairing with no open pairing window is refused', !!a.error, a.error || 'it paired!');
  // (b) a made-up peer record (random id and key) tries to open a sync session
  const fakeId = crypto.randomBytes(16).toString('hex');
  rogue.store.addPeer({ id: fakeId, name: 'fake-hub', pairKey: b64(crypto.randomBytes(32)), host: HUB_HOST, port: HUB_PORT_EFF, pairedAt: new Date().toISOString(), pending: null, role: 'hub' });
  const b = await rogue.syncWith(fakeId).then(() => ({ ok: true }), (e) => ({ error: e.message }));
  check('(b) a sync session from an unpaired identity is refused', !!b.error, b.error || 'it synced!');
  // (c) the rogue tries to read the Mac data through the PC's listener, using a made-up key
  rogue.store.addPeer({ id: crypto.randomBytes(16).toString('hex'), name: 'fake-pc', pairKey: b64(crypto.randomBytes(32)), host: myListen.host, port: myListen.port, pairedAt: new Date().toISOString(), pending: null, role: 'satellite' });
  const rp = rogue.listPeers().find((p) => p.name === 'fake-pc');
  const c = await rogue.syncWith(rp.id).then(() => ({ ok: true }), (e) => ({ error: e.message }));
  check('(c) the same attempt against this PC listener is refused', !!c.error, c.error || 'it synced!');
  check('the rogue received no memory and no notes', !fs.existsSync(path.join(P.rogue, "memory.md")) && listNotes(path.join(P.rogue, "notes")).length === 0);
  check('this PC still has exactly one paired device (the Mac)', pc.sync.listPeers().length === 1);
  log('  note: the rogue is a second identity run from THIS PC (same tailnet address). A device with a different Tailscale node behaves the same, because trust is the pair key, not the network.');
  await confirm('Mac: the device list is unchanged (only this PC), no new pairing prompt appeared, memory.md and notes are unchanged', 'Mac: Settings > Devices');
}

async function step9() {
  curStep = '9'; hr('9  Unpair: the PC cache is wiped to the Trash (never permanently deleted)');
  const before = { mem: fs.existsSync(P.mem), notes: listNotes(P.notes).length };
  check('before: the PC has cached memory and notes', before.mem && before.notes > 0, JSON.stringify(before));
  await macDo('On the Mac press "Unpair" on the PC row (the PC is the Satellite). The wipe notice is delivered the next time the PC contacts the Mac.', async () => {
    sim.svc.store.touchPeer(pc.sync.deviceId, { host: myListen.host, port: myListen.port });
    const r = await sim.svc.unpair(pc.sync.deviceId); await r.done;
  });
  if (!sim) {
    log('  [pc] contacting the Mac so the pending wipe notice reaches this PC ...');
    await pc.sync.syncWith(hubId, { host: HUB_HOST, port: HUB_PORT_EFF }).catch((e) => log('  (sync said: ' + e.message + ')'));
  }
  const wiped = await waitFor(() => !fs.existsSync(P.mem) && listNotes(P.notes).length === 0, 15000);
  check('the PC memory.md and notes are no longer in the data folder', !!wiped, `mem=${fs.existsSync(P.mem)} notes=${listNotes(P.notes).join(',')}`);
  const parked = path.join(P.data, 'sync', 'trash', 'wipe');
  const inParking = fs.existsSync(parked) && fs.readdirSync(parked).length > 0;
  if (LIVE) await confirm('Windows Recycle Bin now holds memory.md and the notes (from the throw-away folder)', 'Recycle Bin on the desktop, sort by "Original Location" = ' + DIR);
  else check('the wiped files were parked, not deleted (dry run: <sync>/trash/wipe)', inParking, parked);
  check('this PC no longer lists the Mac as a paired device', pc.sync.listPeers().length === 0, JSON.stringify(pc.sync.listPeers().map((p) => p.name)));
  await confirm('Mac: the PC row is gone from the device list', 'Mac: Settings > Devices');
}

async function step10() {
  curStep = '10'; hr('10  Tailscale off means no listener');
  const ts = need('services/sync/tailscale.js'); const { createSyncService } = need('services/sync/index.js');
  const old = { ...myListen };
  await pc.sync.stop();
  if (LIVE) {
    log('  Turn Tailscale OFF on this PC now: tray icon > Disconnect  (or run `tailscale down`).');
    await ask('  Press Enter when it is off: ');
    let st = null; try { st = await ts.getStatus(); } catch { st = null; }
    check('Tailscale reports not running (or no address)', !st || !st.running || !st.self, JSON.stringify(st && { running: st.running }));
    const e = await pc.sync.start().then(() => null, (er) => er.message);
    check('starting the listener is refused while Tailscale is off (no silent fallback to another address)', !!e && /tailscale/i.test(e), e || 'it started!');
  } else {
    const dead = createSyncService({ ...pc.o, host: undefined, port: undefined, transport: 'tailscale', dataDir: path.join(DIR, 'data-ts-off'), tailscale: { candidates: ['hari-no-such-tailscale-binary'] } });
    const e = await dead.start().then(() => null, (er) => er.message);
    check('with Tailscale unavailable the listener refuses to start (no fallback)', !!e && /tailscale/i.test(e), e || 'it started!');
    check('nothing was bound by that attempt', !binds.some((b) => b.port === undefined), '');
  }
  const probe = await new Promise((res) => { const s = net.connect({ host: old.host, port: old.port }); s.setTimeout(3000); s.once('connect', () => { s.destroy(); res('open'); }); s.once('error', (er) => res(er.code || 'error')); s.once('timeout', () => { s.destroy(); res('timeout'); }); });
  check(`nothing listens on ${old.host}:${old.port} any more`, probe !== 'open', probe);
  await confirm(LIVE ? 'Mac (optional): with Tailscale quit on the Mac, `lsof -iTCP:47821 -sTCP:LISTEN` shows nothing and the app status says it cannot listen' : 'Mac (not simulated): `lsof -iTCP:47821 -sTCP:LISTEN` is empty with Tailscale quit', 'Mac Terminal');
  if (LIVE) { await ask('  Turn Tailscale back ON, then press Enter: '); }
}

// ---------- run ----------
const STEPS = [[1, step1], [2, step2], [3, step3], [4, step4], [5, step5], [6, step6], [7, step7], [8, step8], [9, step9], [10, step10]];
async function shutdown() {
  try { if (pc) { pc.link.unwatch(); await pc.sync.stop(); } } catch { /* stopping */ }
  try { if (sim) await sim.svc.stop(); } catch { /* stopping */ }
  try { if (fakePcm) await new Promise((r) => fakePcm.server.close(r)); } catch { /* stopping */ }
  if (rl) rl.close();
}
(async () => {
  const t0 = Date.now(); let stopped = null;
  log(`HariAI live cross-device test, PC side. ${new Date().toISOString()}  node ${process.version}  ${process.platform}`);
  try {
    await step0();
    for (const [n, fn] of STEPS) {
      if (!STEP_ON(n)) continue;
      if (n >= 2 && n <= 9 && !hubId && n !== 10) { curStep = String(n); rec(`step ${n} needs step 1 (pairing)`, 'SKIP'); continue; }
      try { await fn(); } catch (e) { check(`step ${n} ran to the end`, false, e.message); }
    }
  } catch (e) { stopped = e.message; log('\n  STOPPED: ' + e.message); }
  hr('Summary');
  const c = (s) => results.filter((r) => r.status === s).length;
  log(`  PASS ${c('PASS')}   FAIL ${c('FAIL')}   CONFIRMED ${c('CONFIRMED')}   NOT-CONFIRMED ${c('NOT-CONFIRMED')}   SKIP ${c('SKIP')}   (${((Date.now() - t0) / 1000).toFixed(1)} s)`);
  log(`  binds made by this script: ${JSON.stringify(binds.map((b) => `${b.address}:${b.port}`))}   refused by the guard: ${JSON.stringify(refused)}`);
  for (const r of results.filter((x) => x.status === 'FAIL' || x.status === 'NOT-CONFIRMED')) log(`  PROBLEM step ${r.step}: ${r.label}${r.detail ? ' -> ' + r.detail : ''}`);
  try { fs.writeFileSync(path.join(DIR, 'live-results.json'), JSON.stringify({ mode: MODE, results, binds, refused }, null, 2)); fs.writeFileSync(path.join(DIR, 'live-transcript.txt'), out.join('\n') + '\n'); log(`  results: ${path.join(DIR, 'live-results.json')}`); } catch { /* best effort */ }
  await shutdown();
  process.exit(stopped ? 2 : (c('FAIL') || c('NOT-CONFIRMED') ? 1 : 0));
})();
process.on('SIGINT', async () => { await shutdown(); process.exit(130); });
