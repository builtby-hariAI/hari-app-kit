// Built by Hari - MIT License
'use strict';
// Crash safety of HariAI's persistence layers (read-only copy loaded by path): the actions log + undo journal, memory.md,
// sync peers/base state, brain devices, synced notes. A "kill" is simulated by letting a write land only partly, then
// throwing, at EVERY mutating fs call of the operation in turn (write, append, rename, copy). After the simulated crash the
// layer is reloaded and must either recover (old or new state, nothing half-parsed) or refuse with a typed error.
// Also: every truncation of every valid state file must reload without an untyped crash.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const H = require('./fuzz-helper');
const { hariAi } = require('./hariai-copy');
const bug = H.bugTest(test);

// Windows: the stores shell out to icacls on every save (100+ ms). Not under test here, so make it instant before the modules load.
const cp = require('node:child_process'); const realExec = cp.execFileSync;
cp.execFileSync = (cmd, ...rest) => (String(cmd).toLowerCase() === 'icacls' ? Buffer.alloc(0) : realExec(cmd, ...rest));

const HA = hariAi();
const t = HA ? test : test.skip;
const req = (rel) => require(path.join(HA.root, rel));
class Kill extends Error {}

// Patch fs so the n-th mutating call "dies": writes/appends land a random prefix first, rename/copy never happen.
function killer() {
  const orig = { w: fs.writeFileSync, a: fs.appendFileSync, r: fs.renameSync, c: fs.copyFileSync };
  const st = { count: 0, killAt: -1, rng: new H.Rng(1) };
  const hit = () => st.count++ === st.killAt;
  fs.writeFileSync = function (file, data, o) { if (hit()) { const b = Buffer.from(data); orig.w.call(fs, file, b.subarray(0, st.rng.int(b.length + 1)), o); throw new Kill('SIMULATED_KILL'); } return orig.w.apply(fs, arguments); };
  fs.appendFileSync = function (file, data, o) { if (hit()) { const b = Buffer.from(data); orig.a.call(fs, file, b.subarray(0, st.rng.int(b.length + 1)), o); throw new Kill('SIMULATED_KILL'); } return orig.a.apply(fs, arguments); };
  fs.renameSync = function () { if (hit()) throw new Kill('SIMULATED_KILL'); return orig.r.apply(fs, arguments); };
  fs.copyFileSync = function () { if (hit()) throw new Kill('SIMULATED_KILL'); return orig.c.apply(fs, arguments); };
  st.restore = () => { fs.writeFileSync = orig.w; fs.appendFileSync = orig.a; fs.renameSync = orig.r; fs.copyFileSync = orig.c; };
  return st;
}
const tmp = (n) => fs.mkdtempSync(path.join(os.tmpdir(), `fz-${n}-`));
const rm = (d) => fs.rmSync(d, { recursive: true, force: true });

// Run scenario: build a fresh state, count the mutating calls of op(), then replay with a kill at a random one.
async function crashCase(rng, scenario) {
  const k = killer();
  const dir = tmp('crash');
  try {
    // dry run to learn how many mutating calls the operation makes
    const d0 = tmp('dry'); const c0 = await scenario.setup(d0);
    k.count = 0; k.killAt = -1; await scenario.op(c0); const n = k.count; rm(d0);
    const ctx = await scenario.setup(dir);
    k.count = 0; k.killAt = rng.int(Math.max(1, n)); k.rng = new H.Rng(rng.int(1e9));
    let killed = false;
    try { await scenario.op(ctx); } catch (e) { if (!(e instanceof Kill)) throw e; killed = true; }
    k.killAt = -1; k.restore();
    await scenario.verify(ctx, killed, rng);
  } finally { k.restore(); rm(dir); }
}

// ---------- actions log + undo journal ----------
const entry = (target) => ({ action: 'move_to_trash', target, brain: 'local', dry_run: false, result: 'ok' });
const actionScenario = (opName) => ({
  setup(dir) {
    const { ActionLog } = req('ai/core/src/actions.js');
    const log = new ActionLog(path.join(dir, 'actions.log'));
    for (const n of ['old1', 'old2', 'old3']) log.append(entry(n), { kind: 'trash', path: n });
    return { dir, log, file: path.join(dir, 'actions.log'), ActionLog };
  },
  async op(c) {
    if (opName === 'append') c.log.append(entry('new'), { kind: 'trash', path: 'new' });
    if (opName === 'prune') c.log.prune(30, Date.now() + 40 * 86400000);
    if (opName === 'undo') await c.log.undo(2, { trash: async () => {} });
  },
  async verify(c, killed) {
    const log = new c.ActionLog(c.file); // "restart": a fresh instance reads whatever the crash left
    const rows = H.typedOutcome(() => log.read(500)).value;
    for (const r of rows) assert.equal(typeof r.action, 'string');
    const targets = new Set(rows.map((r) => r.target));
    if (opName !== 'prune') for (const n of ['old1', 'old2', 'old3']) assert.ok(targets.has(n), `entry ${n} lost by a crash during ${opName}`);
    const j = H.typedOutcome(() => log.journal()).value;
    for (const r of j) assert.ok(r.id && r.undo && r.undo.kind);
    if (opName !== 'prune') assert.ok(j.length >= 3, 'undo journal lost rows during ' + opName);
    H.typedOutcome(() => log.undoList()); H.typedOutcome(() => log.recent());
    // the layer must keep working after the crash: a new action is logged and readable
    const raw = fs.existsSync(c.file) ? fs.readFileSync(c.file, 'utf8') : '';
    log.append(entry('after'), { kind: 'trash', path: 'after' });
    if (raw === '' || raw.endsWith('\n')) { // a torn last line glues to the next append: known bug below
      assert.ok(log.read(500).some((r) => r.target === 'after'), 'new action not readable after crash during ' + opName);
    }
    assert.ok(log.journal().some((r) => r.target === 'after'), 'undo row for the new action lost after crash during ' + opName);
  },
});
for (const n of ['append', 'prune', 'undo']) {
  t(`crash safety: actions log + undo journal survive a kill at every write during ${n}`, async () => {
    await H.fuzz('crash-actions-' + n, (rng) => crashCase(rng, actionScenario(n)), { maxCaseMs: 5000, minCases: 8 });
  });
}

// ---------- memory.md (ai/core Memory) ----------
t('crash safety: Memory.add killed mid-write reloads without a crash and with well-formed facts', async () => {
  const { Memory } = req('ai/core/src/memory.js');
  await H.fuzz('crash-memory', (rng) => crashCase(rng, {
    setup(dir) { const file = path.join(dir, 'memory.md'); const m = new Memory(file); for (const f of ['Tea is good', 'Dog is Rex', 'Cat is Tom']) m.add(f, 'owner'); return { file, Memory }; },
    op(c) { new c.Memory(c.file).add('Fish is Bob', 'owner'); },
    verify(c) {
      const list = H.typedOutcome(() => new c.Memory(c.file).list()).value;
      for (const e of list) { assert.ok(e.fact && ['claude', 'local', 'owner'].includes(e.source) && /^\d{4}-\d{2}-\d{2}$/.test(e.date)); }
      const m = new c.Memory(c.file); assert.ok(['added', 'duplicate'].includes(m.add('Bird is Kiwi', 'owner').status));
    },
  }), { maxCaseMs: 5000, minCases: 8 });
});

// ---------- sync store (peers.json, base files) and brain devices ----------
const storeScenario = {
  setup(dir) { const { Store } = req('services/sync/store.js'); const s = new Store(dir, 'A'); s.addPeer({ id: 'a'.repeat(32), name: 'P1', pairKey: 'k1' }); s.setBase('a'.repeat(32), { 'x.md': 'h' }); return { dir, Store, id: s.self.id }; },
  op(c) { const s = new c.Store(c.dir, 'A'); s.addPeer({ id: 'b'.repeat(32), name: 'P2', pairKey: 'k2' }); s.setBase('b'.repeat(32), { 'y.md': 'h' }); s.touchPeer('a'.repeat(32), { lastSync: 'now' }); },
  verify(c) {
    const s = H.typedOutcome(() => new c.Store(c.dir, 'A'), () => 'reload').value; // reload must not crash
    assert.ok(s.self && s.self.id);
    H.typedOutcome(() => s.listPeers()); H.typedOutcome(() => s.getBase('a'.repeat(32))); H.typedOutcome(() => s.getBase('b'.repeat(32)));
    s.addPeer({ id: 'c'.repeat(32), name: 'P3', pairKey: 'k3' }); // and it keeps working
    assert.ok(s.getPeer('c'.repeat(32)));
  },
};
t('crash safety: sync Store killed mid-write reloads without a crash and keeps working', async () => {
  await H.fuzz('crash-store', (rng) => crashCase(rng, storeScenario), { maxCaseMs: 5000, minCases: 8 });
});
t('crash safety: brain DeviceStore killed mid-write reloads without a crash and keeps working', async () => {
  const { DeviceStore } = req('services/brain/devices.js');
  await H.fuzz('crash-devices', (rng) => crashCase(rng, {
    setup(dir) { const d = new DeviceStore(dir); const a = d.add('phone1'); return { dir, DeviceStore, tok: a.token }; },
    op(c) { const d = new c.DeviceStore(c.dir); d.add('phone2'); d.remove('nope'); },
    verify(c) { const d = H.typedOutcome(() => new c.DeviceStore(c.dir)).value; H.typedOutcome(() => d.list()); H.typedOutcome(() => d.verify(c.tok)); assert.ok(d.add('p3').token); },
  }), { maxCaseMs: 5000, minCases: 8 });
});

// ---------- synced notes: tmp + rename ----------
t('crash safety: applyFile killed at any write leaves the note either old or new, never torn', async () => {
  const N = req('services/sync/notes-sync.js'); const crypto = require('node:crypto');
  const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
  const next = Buffer.from('NEW CONTENT '.repeat(40));
  await H.fuzz('crash-notes', (rng) => crashCase(rng, {
    setup(dir) { fs.writeFileSync(path.join(dir, 'a.md'), 'OLD CONTENT'); return { dir }; },
    op(c) { N.applyFile(c.dir, 'a.md', next, { h: sha(next), m: 1700000000000 }, N.buildManifest(c.dir), {}, { local: 'L', remote: 'R' }); },
    verify(c) {
      const now = fs.readFileSync(path.join(c.dir, 'a.md'));
      assert.ok(now.equals(Buffer.from('OLD CONTENT')) || now.equals(next), 'torn note: ' + now.length + ' bytes');
      for (const m of Object.values(N.buildManifest(c.dir))) assert.match(m.h, /^[0-9a-f]{64}$/);
    },
  }), { maxCaseMs: 5000, minCases: 8 });
});

// ---------- truncation sweeps: every prefix of every valid state file reloads cleanly ----------
function sweep(valid, load, { step = Math.max(1, Math.ceil(valid.length / 40)) } = {}) {
  const dir = tmp('sweep');
  try {
    for (let n = 0; n <= valid.length; n += step) { fs.writeFileSync(path.join(dir, 'f'), valid.subarray(0, n)); load(dir, path.join(dir, 'f'), n); }
  } finally { rm(dir); }
}
t('truncation sweep: actions.log, actions.undo.jsonl and memory.md reload at every cut point', () => {
  const { ActionLog } = req('ai/core/src/actions.js'); const { Memory } = req('ai/core/src/memory.js'); const { parseMemory } = req('services/local-api/memory.js');
  const { mergeMemory } = req('services/sync/memory-merge.js');
  const d = tmp('seed');
  try {
    const log = new ActionLog(path.join(d, 'actions.log'));
    for (const n of ['a', 'b', 'c']) log.append(entry(n), { kind: 'trash', path: n });
    const logBytes = fs.readFileSync(path.join(d, 'actions.log')); const jBytes = fs.readFileSync(path.join(d, 'actions.undo.jsonl'));
    sweep(logBytes, (dir, f) => { const l = new ActionLog(f); H.typedOutcome(() => l.read(50)); H.typedOutcome(() => l.recent()); H.typedOutcome(() => l.prune(30)); });
    sweep(jBytes, (dir, f, n) => {
      fs.copyFileSync(f, path.join(dir, 'actions.undo.jsonl'));
      const l = new ActionLog(path.join(dir, 'actions.log'));
      for (const r of H.typedOutcome(() => l.journal()).value) assert.ok(r.undo.kind);
      H.typedOutcome(() => l.undoList());
    });
    const mem = Buffer.from('- Tea is good (source: owner, date: 2026-01-05)\n- Dog is Rex (source: local, date: 2026-02-01)\nplain\n');
    sweep(mem, (dir, f, n) => {
      for (const e of H.typedOutcome(() => new Memory(f).list()).value) assert.ok(e.fact && e.date);
      const p = parseMemory(mem.subarray(0, n).toString('utf8')); assert.ok(p.entries.every((e) => e.fact));
      assert.equal(typeof mergeMemory(mem.subarray(0, n).toString('utf8'), mem.toString('utf8')), 'string');
    });
  } finally { rm(d); }
});
t('truncation sweep: peers.json, base file and devices.json never crash a reload', () => {
  const { Store } = req('services/sync/store.js'); const { DeviceStore } = req('services/brain/devices.js');
  const d = tmp('seed2');
  try {
    const s = new Store(d, 'A'); s.addPeer({ id: 'a'.repeat(32), name: 'P', pairKey: 'k' }); s.setBase('a'.repeat(32), { 'x.md': 'h' });
    const peers = fs.readFileSync(path.join(d, 'sync', 'peers.json')); const base = fs.readFileSync(path.join(d, 'sync', 'base-' + 'a'.repeat(32) + '.json'));
    sweep(peers, (dir, f) => { fs.mkdirSync(path.join(dir, 'sync'), { recursive: true }); fs.copyFileSync(f, path.join(dir, 'sync', 'peers.json')); const st = H.typedOutcome(() => new Store(dir, 'A')).value; assert.ok(st.self.id); st.listPeers(); });
    sweep(base, (dir, f) => { const st = new Store(dir, 'A'); fs.copyFileSync(f, path.join(dir, 'sync', 'base-' + 'a'.repeat(32) + '.json')); assert.equal(typeof st.getBase('a'.repeat(32)), 'object'); });
    const dv = new DeviceStore(d); dv.add('phone'); const devices = fs.readFileSync(path.join(d, 'brain', 'devices.json'));
    sweep(devices, (dir, f) => { fs.mkdirSync(path.join(dir, 'brain'), { recursive: true }); fs.copyFileSync(f, path.join(dir, 'brain', 'devices.json')); const x = H.typedOutcome(() => new DeviceStore(dir)).value; x.list(); x.verify('x'.repeat(43)); });
  } finally { rm(d); }
});

// ---------- known bugs ----------
bug('BUG hariai ai/core/src/actions.js:68 appendFileSync after a torn last line (no newline) glues the new entry onto the damaged one and loses it', () => {
  const { ActionLog } = req('ai/core/src/actions.js');
  const d = tmp('b1');
  try {
    const f = path.join(d, 'actions.log'); const log = new ActionLog(f);
    log.append(entry('one'));
    fs.appendFileSync(f, '{"time":"2026-01-01T00:00:00+00:00","action":"mo'); // killed mid-append
    log.append(entry('two'));
    assert.ok(log.read(50).some((r) => r.target === 'two'), 'entry "two" was swallowed by the torn line');
  } finally { rm(d); }
});
bug('BUG hariai ai/core/src/memory.js:26 Memory writes memory.md in place (writeFileSync): a kill mid-write truncates the file and drops the OLDEST facts', () => {
  const { Memory } = req('ai/core/src/memory.js');
  const d = tmp('b2');
  const k = killer();
  try {
    const file = path.join(d, 'memory.md'); const m = new Memory(file);
    for (const f of ['Tea is good', 'Dog is Rex', 'Cat is Tom']) m.add(f, 'owner');
    k.count = 0; k.killAt = 0; k.rng = { int: () => 20 }; // only 20 bytes of the new file land
    try { m.add('Fish is Bob', 'owner'); } catch (e) { if (!(e instanceof Kill)) throw e; }
    k.restore();
    assert.equal(new Memory(file).list().length, 3, 'old facts must survive a crash (write to a temp file, then rename)');
  } finally { k.restore(); rm(d); }
});
bug('BUG hariai services/sync/store.js:31 + brain/devices.js:26 peers.json / devices.json are written in place: a kill mid-write loses every paired device (the loader then silently starts empty)', () => {
  const { Store } = req('services/sync/store.js');
  const d = tmp('b3'); const k = killer();
  try {
    const s = new Store(d, 'A'); s.addPeer({ id: 'a'.repeat(32), name: 'P1', pairKey: 'k1' });
    k.count = 0; k.killAt = 0; k.rng = { int: () => 30 };
    try { s.addPeer({ id: 'b'.repeat(32), name: 'P2', pairKey: 'k2' }); } catch (e) { if (!(e instanceof Kill)) throw e; }
    k.restore();
    assert.ok(new Store(d, 'A').getPeer('a'.repeat(32)), 'paired peer lost after a crash');
  } finally { k.restore(); rm(d); }
});
bug('BUG hariai services/sync/store.js:29 peers.json containing valid JSON of the wrong shape (null, {}) crashes the constructor / addPeer with a TypeError', () => {
  const { Store } = req('services/sync/store.js');
  const d = tmp('b4');
  try {
    fs.mkdirSync(path.join(d, 'sync'), { recursive: true });
    for (const txt of ['null', '{}', '[]', '{"self":null}']) {
      fs.writeFileSync(path.join(d, 'sync', 'peers.json'), txt);
      const s = new Store(d, 'A'); s.addPeer({ id: 'a'.repeat(32), name: 'P', pairKey: 'k' });
    }
  } finally { rm(d); }
});
bug('BUG hariai services/brain/devices.js:24 devices.json containing null / {} throws a TypeError on verify() (Object.values(undefined))', () => {
  const { DeviceStore } = req('services/brain/devices.js');
  const d = tmp('b5');
  try {
    fs.mkdirSync(path.join(d, 'brain'), { recursive: true });
    for (const txt of ['null', '{}']) { fs.writeFileSync(path.join(d, 'brain', 'devices.json'), txt); const x = new DeviceStore(d); x.verify('x'.repeat(43)); x.add('p'); }
  } finally { rm(d); }
});
