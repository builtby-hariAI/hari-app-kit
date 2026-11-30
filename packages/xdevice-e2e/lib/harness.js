// Built by Hari - MIT License
'use strict';
// Harness: spawns simulated devices (separate Node processes), runs scenarios, collects checks and findings.
// Two outcomes are kept apart on purpose:
//   ctx.check(label, cond)             a HARNESS/expectation assertion. If it fails the scenario FAILS (fix the harness or the test).
//   ctx.expect(label, cond, finding)   an expectation about PRODUCT behaviour. If it fails a finding (bug / gap) is recorded
//                                      with file:line and the scenario carries on; it does not fail the run.
const { fork } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const net = require('node:net');
const { SRC } = require('./sources');

const WORK_ROOT = path.resolve(__dirname, '..', '.work');
const DEVICE_JS = path.join(__dirname, 'device.js');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer(); s.once('error', reject);
    s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
  });
}

// file:line of the first line of a product file matching `re` (so the report never carries stale line numbers).
function loc(dirKey, file, re) {
  const base = SRC[dirKey] || dirKey;
  let isFile = false; try { isFile = fs.statSync(base).isFile(); } catch { /* missing */ }
  const abs = isFile ? base : (path.isAbsolute(file) ? file : path.join(base, file));
  try {
    const lines = fs.readFileSync(abs, 'utf8').split(/\r?\n/);
    const i = lines.findIndex((l) => (re instanceof RegExp ? re.test(l) : l.includes(re)));
    return `${abs.replace(/\\/g, '/')}:${i < 0 ? '?' : i + 1}`;
  } catch { return `${abs}:?`; }
}

class Device {
  constructor(name, kind, dir) {
    this.name = name; this.kind = kind; this.dir = dir; this.seq = 0; this.pending = new Map(); this.events = []; this.waiters = []; this.crashes = []; this.alive = false;
  }
  async start() {
    fs.mkdirSync(this.dir, { recursive: true });
    const tmp = path.join(this.dir, 'tmp'); fs.mkdirSync(tmp, { recursive: true });
    this.proc = fork(DEVICE_JS, [this.name, this.kind, this.dir], {
      env: { ...process.env, TEMP: tmp, TMP: tmp, TMPDIR: tmp, HARI_APPS_DIR: path.join(this.dir, 'apps'), XDEVICE_SYNC_DIR: SRC.syncDir },
      stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
    });
    this.stderr = ''; this.proc.stderr.on('data', (d) => { this.stderr += d; });
    this.proc.on('message', (m) => this._onMessage(m));
    this.proc.on('exit', (code, sig) => { this.alive = false; this.exit = { code, sig }; for (const p of this.pending.values()) p.reject(new Error(`device ${this.name} exited (${sig || code})`)); this.pending.clear(); });
    await this.once('ready', 15000);
    this.alive = true;
    return this;
  }
  _onMessage(m) {
    if (m.evt) {
      if (m.evt === 'crash') this.crashes.push(m.message);
      const w = this.waiters.findIndex((x) => x.evt === m.evt);
      if (w >= 0) { const [x] = this.waiters.splice(w, 1); x.resolve(m); } else this.events.push(m);
      return;
    }
    const p = this.pending.get(m.id); if (!p) return;
    this.pending.delete(m.id);
    if (m.ok) p.resolve(m.result); else p.reject(Object.assign(new Error(m.error.message), { code: m.error.code, remoteStack: m.error.stack }));
  }
  once(evt, timeoutMs = 20000) {
    const i = this.events.findIndex((e) => e.evt === evt);
    if (i >= 0) return Promise.resolve(this.events.splice(i, 1)[0]);
    let w; let t;
    const p = new Promise((resolve, reject) => {
      w = { evt, resolve: (v) => { clearTimeout(t); resolve(v); } }; this.waiters.push(w);
      t = setTimeout(() => { this.waiters = this.waiters.filter((x) => x !== w); reject(new Error(`${this.name}: timed out waiting for event ${evt}`)); }, timeoutMs);
    });
    p.cancel = () => { clearTimeout(t); this.waiters = this.waiters.filter((x) => x !== w); };
    return p;
  }
  // rpc(cmd, args) resolves with the result and rejects with the device-side error.
  rpc(cmd, args = {}, timeoutMs = 30000) {
    if (!this.alive) return Promise.reject(new Error(`device ${this.name} is not running`));
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => { this.pending.delete(id); reject(new Error(`${this.name}.${cmd} timed out`)); }, timeoutMs);
      this.pending.set(id, { resolve: (v) => { clearTimeout(t); resolve(v); }, reject: (e) => { clearTimeout(t); reject(e); } });
      this.proc.send({ id, cmd, args });
    });
  }
  // Like rpc but never throws: {ok, result} / {ok:false, error}. For calls that are SUPPOSED to be refused.
  async try(cmd, args, timeoutMs) {
    try { return { ok: true, result: await this.rpc(cmd, args, timeoutMs) }; } catch (e) { return { ok: false, error: e }; }
  }
  async kill() { // abrupt death, like pulling the plug
    if (!this.alive) return; const done = new Promise((r) => this.proc.once('exit', r)); this.proc.kill('SIGKILL'); await done;
  }
  async stop() {
    if (!this.alive) return;
    try { await this.rpc('shutdown', {}, 2000); } catch { /* going away */ }
    await Promise.race([new Promise((r) => this.proc.once('exit', r)), sleep(1500)]);
    if (this.alive) await this.kill();
  }
}

// Pair `conn` into `hub` with the real 6-digit flow: each person reads the digits off the OTHER device.
// typedOnConn/typedOnHub override what is typed (for wrong-code scenarios). Returns {ok, peer|error, codes}.
async function pairViaCode(hub, conn, { typedOnConn, typedOnHub, hubPort, hubSays, connSays } = {}) {
  await hub.rpc('pairOpen', { peerRole: hubSays });
  const connP = conn.try('pairWith', { host: '127.0.0.1', port: hubPort, peerRole: connSays });
  const hubCode = await hub.once('hub-code', 15000).catch(() => null);
  const connCode = await conn.once('conn-code', 15000).catch(() => null);
  if (hubCode) await conn.rpc('pairPrompt', { code: typedOnConn !== undefined ? typedOnConn : hubCode.sas });   // person at the connected device types what the hub shows
  if (connCode && hubCode) {
    const apW = hub.once('approve', 15000); apW.catch(() => null);
    const ap = await Promise.race([apW.catch(() => null), connP.then(() => null)]); apW.cancel();
    if (ap && ap.evt === 'approve')
    await hub.rpc('pairType', { code: typedOnHub !== undefined ? typedOnHub : connCode.sas });                  // person at the hub types what the connected device shows
  }
  const r = await connP;
  return { ...(r.ok ? { ok: true, peer: r.result } : { ok: false, error: r.error.message }), codes: { hub: hubCode && hubCode.sas, conn: connCode && connCode.sas } };
}

function makeContext(scn, runDir, findings, devicesSeen) {
  const ctx = {
    t0: Date.now(), checks: [], devices: [], notes: [], dir: path.join(runDir, scn.id),
    async device(name, kind) {
      const d = await new Device(name, kind, path.join(ctx.dir, name)).start(); ctx.devices.push(d); devicesSeen.push(d); return d;
    },
    check(label, cond, detail) { ctx.checks.push({ label, pass: !!cond, detail: detail === undefined ? undefined : String(detail), at: Date.now() - ctx.t0 }); return !!cond; },
    // product expectation: failing records a finding instead of failing the run
    expect(label, cond, finding) {
      const pass = !!cond;
      ctx.checks.push({ label, pass: true, product: pass ? 'ok' : (finding.kind || 'bug') });
      if (!pass) { findings.push({ ...finding, kind: finding.kind || 'bug', scenario: scn.id, label }); }
      return pass;
    },
    note(t) { ctx.notes.push(t); },
    sleep, freePort, loc, pairViaCode,
  };
  return ctx;
}

async function runScenario(scn, runDir, findings, devicesSeen) {
  const ctx = makeContext(scn, runDir, findings, devicesSeen);
  const t0 = Date.now(); let error = null;
  try { await scn.run(ctx); } catch (e) { error = e; }
  for (const d of ctx.devices) { if (d.crashes.length) ctx.checks.push({ label: `device ${d.name} had no unhandled errors`, pass: false, detail: d.crashes.join(' | ').slice(0, 300) }); }
  const binds = [];
  for (const d of ctx.devices) { if (d.alive) { try { const b = await d.rpc('binds', {}, 3000); binds.push({ device: d.name, ...b }); } catch { /* gone */ } } }
  for (const d of ctx.devices) await d.stop();
  const failed = ctx.checks.filter((c) => !c.pass);
  return { id: scn.id, title: scn.title, covers: scn.covers, ms: Date.now() - t0, checks: ctx.checks, notes: ctx.notes, binds, status: error ? 'ERROR' : failed.length ? 'FAIL' : 'PASS',
    error: error ? String(error.stack || error).split('\n').slice(0, 6).join('\n') : null };
}

module.exports = { Device, runScenario, pairViaCode, freePort, loc, sleep, WORK_ROOT };
