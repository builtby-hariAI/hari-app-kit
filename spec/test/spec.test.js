// Built by Hari - MIT License
'use strict';
// Loads every fixture in spec/fixtures and checks it. Run: node --test spec/test/spec.test.js
//
// The sync handshake fixture is checked twice:
//  1. against ref.js, an independent implementation written from the spec text (always runs);
//  2. against the real app code (services/sync/crypto.js + memory-merge.js) when it exists on this disk.
//     Point HARI_SYNC_DIR at the services/sync folder to use another location. If the folder is missing,
//     step 2 is skipped and ref.js (a copy of the same minimal functions) is the check.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ref = require('./ref');

const root = path.join(__dirname, '..');
const fx = (n) => JSON.parse(fs.readFileSync(path.join(root, 'fixtures', n), 'utf8'));
const specFile = (n) => JSON.parse(fs.readFileSync(path.join(root, n), 'utf8'));
const hex = (s) => Buffer.from(s, 'hex');
const SYNC_DIR = process.env.HARI_SYNC_DIR || 'C:/Developer/Projects/_wt/sync/services/sync';
const hasReal = fs.existsSync(path.join(SYNC_DIR, 'crypto.js'));
const real = hasReal ? require(path.join(SYNC_DIR, 'crypto.js')) : null;
const realMerge = hasReal && fs.existsSync(path.join(SYNC_DIR, 'memory-merge.js')) ? require(path.join(SYNC_DIR, 'memory-merge.js')) : null;

test('every fixture file is valid JSON and declares spec 1', () => {
  const files = fs.readdirSync(path.join(root, 'fixtures')).filter((f) => f.endsWith('.json'));
  assert.ok(files.length >= 9);
  for (const f of files) assert.equal(fx(f).spec, 1, f);
});

// ---------------- tools ----------------
test('tools.json: names unique, schemas well formed, conventions names present, forbidden names absent', () => {
  const t = specFile('tools.json');
  const names = t.tools.map((x) => x.name);
  assert.equal(new Set(names).size, names.length);
  for (const n of ['system_stats', 'add_note', 'read_notes', 'remember', 'open_app', 'open_file', 'find_files', 'move_to_trash',
    'frontmost_app', 'run_shortcut', 'show_widget', 'update_widget', 'remove_widget', 'list_widgets', 'game_mode']) assert.ok(names.includes(n), n);
  for (const x of t.tools) {
    assert.match(x.name, /^[a-z_]+$/);
    assert.equal(x.input_schema.type, 'object', x.name);
    assert.equal(x.input_schema.additionalProperties, false, x.name);
    assert.ok(['read', 'write', 'destructive'].includes(x.effect), x.name);
    assert.ok(!t.forbidden.includes(x.name), x.name);
  }
  assert.equal(t.tools.find((x) => x.name === 'move_to_trash').undoable, true);
});

test('tool-calls fixture: valid inputs pass and invalid inputs fail for every tool', () => {
  const t = specFile('tools.json'); const calls = fx('tool-calls.json').calls;
  assert.deepEqual(Object.keys(calls).sort(), t.tools.map((x) => x.name).sort());
  for (const tool of t.tools) {
    const c = calls[tool.name];
    assert.ok(c.valid.length > 0 && c.invalid.length > 0, tool.name);
    for (const v of c.valid) assert.equal(ref.validate(tool.input_schema, v), null, `${tool.name} ${JSON.stringify(v)}`);
    for (const v of c.invalid) assert.notEqual(ref.validate(tool.input_schema, v), null, `${tool.name} ${JSON.stringify(v)}`);
  }
});

// ---------------- memory.md ----------------
test('memory: parse, reject, merge golden cases (ref + real code)', () => {
  const f = fx('memory-merge.json');
  for (const c of f.cases) {
    assert.equal(ref.mergeMemory(c.local, c.remote), c.merged, c.name);
    assert.equal(ref.mergeMemory(c.remote, c.local), c.merged, c.name + ' (swapped)');
    if (realMerge && !c.real_pending) assert.equal(realMerge.mergeMemory(c.local, c.remote), c.merged, 'real: ' + c.name); // real_pending: spec changed 30 Nov 2026, the HariAI Windows merge must follow (see docs/handoff)
  }
  for (const v of f.parse.valid) { assert.deepEqual(ref.parseMemory(v.line).entries, [v.entry]); assert.equal(ref.fmt(v.entry), v.line); }
  for (const l of f.parse.invalid_lines) assert.equal(ref.parseMemory(l).entries.length, 0, l);
  for (const r of f.parse.rejected_entries) assert.equal(ref.validateEntry(r.entry), r.reason, JSON.stringify(r.entry).slice(0, 80));
  for (const a of f.parse.accepted_entries) assert.equal(ref.validateEntry(a), null, a.why);
});

test('string rules: length counts code points, order is UTF-8 byte order, trim/collapse touch only space and tab', () => {
  assert.equal(ref.cps('\u{1F600}'), 1);
  assert.equal('\u{1F600}'.length, 2); // the JS trap the spec avoids
  assert.ok(ref.cmp('\uff5e', '\u{1F600}') < 0);
  assert.ok('\u{1F600}' < '\uff5e'); // UTF-16 order says the opposite
  assert.equal(ref.cmp('a', 'a'), 0);
  assert.equal(ref.canon({ b: 1, a: [true, 'x'] }), '{"a":[true,"x"],"b":1}');
});

// ---------------- actions.log ----------------
test('actions.log: valid lines pass, invalid lines fail with the given reason', () => {
  const f = fx('actions-log.json');
  for (const l of f.valid) assert.equal(ref.validateActionLine(l), null, l);
  for (const i of f.invalid) assert.equal(ref.validateActionLine(i.line), i.reason);
});

// ---------------- notes + settings ----------------
test('notes: wants plan, winner rule, conflict names, safe paths', () => {
  const f = fx('notes-plan.json');
  for (const c of f.plan_wants) assert.deepEqual(ref.planWants(c.local, c.remote, c.base), c.want, c.name);
  for (const c of f.local_wins) assert.equal(ref.localWins(c.local, c.remote), c.result);
  for (const c of f.conflict_name) assert.equal(ref.conflictName(c.path, c.device, c.mtime_ms), c.name);
  for (const p of f.safe_paths.ok) assert.equal(ref.safeRelPath(p), true, p);
  for (const p of f.safe_paths.refused) assert.equal(ref.safeRelPath(p), false, p);
});

test('settings: allowlist, last-writer-wins, ties converge, secret-looking keys refused', () => {
  for (const c of fx('settings-merge.json').cases) assert.deepEqual(ref.mergeSettings(c.local, c.remote, c.allowlist), c.patch, c.name);
  // convergence: whatever the order, both devices end on the same value
  const a = { theme: { value: 'dark', updatedAt: 5 } }; const b = { theme: { value: 'light', updatedAt: 5 } };
  const endA = { ...a, ...ref.mergeSettings(a, b, ['theme']) }; const endB = { ...b, ...ref.mergeSettings(b, a, ['theme']) };
  assert.deepEqual(endA, endB);
});

// ---------------- sync handshake ----------------
const hs = fx('sync-handshake.json');

test('handshake: framing and constants', () => {
  assert.equal(hs.proto, 'hariai-sync/1');
  assert.equal(hs.port, 47821);
  assert.equal(hs.maxFrame, 4 * 1024 * 1024);
  assert.equal(ref.frame(hex(hs.framing.payloadHex)).toString('hex'), hs.framing.frameHex);
});

test('handshake: pairing fixture (ref implementation)', () => {
  const p = hs.pairing;
  const privI = ref.privFromRaw(hex(p.ephI_private)); const privR = ref.privFromRaw(hex(p.ephR_private));
  assert.equal(ref.pubRaw(privI).toString('hex'), p.ephI_public);
  assert.equal(ref.pubRaw(privR).toString('hex'), p.ephR_public);
  assert.equal(ref.sha256(hex(p.ephI_public), hex(p.nI)).toString('hex'), p.commit);
  const T = Buffer.concat([hex(p.ephI_public), hex(p.nI), hex(p.ephR_public), hex(p.nR)]);
  assert.equal(T.toString('hex'), p.transcript);
  const secret = ref.dh(privI, hex(p.ephR_public));
  assert.equal(secret.toString('hex'), p.sharedSecret);
  assert.equal(ref.dh(privR, hex(p.ephI_public)).toString('hex'), p.sharedSecret);
  const k = ref.sessionKeys(secret, Buffer.alloc(0), Buffer.concat([Buffer.from('pair'), T]));
  assert.equal(k.i2r.toString('hex'), p.keys.i2r); assert.equal(k.r2i.toString('hex'), p.keys.r2i);
  assert.equal(ref.sas(T), p.sas);
  assert.match(p.sas, /^\d{6}$/);
  assert.equal(ref.hkdf(secret, T, 'hariai-pairkey').toString('hex'), p.pairKey);
  for (const f of p.frames) {
    const key = f.from === 'initiator' ? k.i2r : k.r2i;
    assert.equal(ref.seal(key, f.counter, f.message).toString('hex'), f.sealedHex);
    assert.deepEqual(ref.open(key, f.counter, hex(f.sealedHex)), f.message);
  }
});

test('handshake: commit-then-reveal is enforced (fixture): the reveal must match the commitment', () => {
  const p = hs.pairing;
  assert.equal(ref.pairCommitOk(hex(p.commit), hex(p.ephI_public), hex(p.nI)), true);
  const badN = Buffer.from(hex(p.nI)); badN[0] ^= 1;
  assert.equal(ref.pairCommitOk(hex(p.commit), hex(p.ephI_public), badN), false, 'changed nonce');
  const badE = Buffer.from(hex(p.ephI_public)); badE[5] ^= 1;
  assert.equal(ref.pairCommitOk(hex(p.commit), badE, hex(p.nI)), false, 'changed key');
  assert.equal(ref.pairCommitOk(Buffer.alloc(5), hex(p.ephI_public), hex(p.nI)), false, 'short commitment');
});

test('handshake: session fixture (ref implementation): MACs, keys, frames, tamper and replay', () => {
  const s = hs.session; const pairKey = hex(hs.pairing.pairKey);
  const T = Buffer.concat([hex(s.idInitiator), hex(s.ephI_public), hex(s.nI), hex(s.ephR_public), hex(s.nR)]);
  assert.equal(T.toString('hex'), s.transcript);
  assert.equal(ref.hmac(pairKey, 'R', T).toString('hex'), s.macR);
  assert.equal(ref.hmac(pairKey, 'I', T).toString('hex'), s.macI);
  const secret = ref.dh(ref.privFromRaw(hex(s.ephI_private)), hex(s.ephR_public));
  assert.equal(secret.toString('hex'), s.sharedSecret);
  const k = ref.sessionKeys(secret, pairKey, Buffer.concat([Buffer.from('sync'), T]));
  assert.equal(k.i2r.toString('hex'), s.keys.i2r); assert.equal(k.r2i.toString('hex'), s.keys.r2i);
  for (const f of s.frames) {
    const key = f.from === 'initiator' ? k.i2r : k.r2i;
    assert.equal(ref.seal(key, f.counter, f.message).toString('hex'), f.sealedHex);
    assert.deepEqual(ref.open(key, f.counter, hex(f.sealedHex)), f.message);
  }
  const first = hex(s.frames[0].sealedHex);
  const bad = Buffer.from(first); bad[0] ^= 1;
  assert.throws(() => ref.open(k.i2r, 0, bad), 'tampering must fail');
  assert.throws(() => ref.open(k.i2r, 1, first), 'replay or reorder (wrong counter) must fail');
  assert.throws(() => ref.open(k.r2i, 0, first), 'wrong direction key must fail');
});

test('handshake: fixture matches the REAL sync crypto code (services/sync/crypto.js)', { skip: !hasReal && 'sync code not on this disk; ref.js check above is the fallback' }, () => {
  const p = hs.pairing; const s = hs.session;
  assert.equal(real.PROTO, hs.proto);
  assert.equal(real.MAX_FRAME, hs.maxFrame);
  const privI = ref.privFromRaw(hex(p.ephI_private));
  const T = hex(p.transcript);
  assert.equal(real.sha256(hex(p.ephI_public), hex(p.nI)).toString('hex'), p.commit);
  const secret = real.dh(privI, hex(p.ephR_public));
  assert.equal(secret.toString('hex'), p.sharedSecret);
  const k = real.sessionKeys(secret, Buffer.alloc(0), Buffer.concat([Buffer.from('pair'), T]));
  assert.equal(k.i2r.toString('hex'), p.keys.i2r);
  assert.equal(real.sasFromTranscript(T), p.sas);
  assert.equal(real.hkdf(secret, T, 'hariai-pairkey').toString('hex'), p.pairKey);
  const pairKey = hex(p.pairKey); const T2 = hex(s.transcript);
  assert.equal(real.hmac(pairKey, 'R', T2).toString('hex'), s.macR);
  assert.equal(real.hmac(pairKey, 'I', T2).toString('hex'), s.macI);
  const secret2 = real.dh(ref.privFromRaw(hex(s.ephI_private)), hex(s.ephR_public));
  const k2 = real.sessionKeys(secret2, pairKey, Buffer.concat([Buffer.from('sync'), T2]));
  assert.equal(k2.i2r.toString('hex'), s.keys.i2r); assert.equal(k2.r2i.toString('hex'), s.keys.r2i);
  const rx = new real.SecureChannel({}, k2.r2i, k2.i2r); // responder: sends r2i, receives i2r
  assert.deepEqual(rx.open(hex(s.frames[0].sealedHex)), s.frames[0].message);
  assert.deepEqual(rx.open(hex(s.frames[2].sealedHex)), s.frames[2].message); // counter 1 follows counter 0
  const tx = new real.SecureChannel({}, k2.r2i, k2.i2r);
  assert.equal(tx.seal(s.frames[1].message).toString('hex'), s.frames[1].sealedHex);
});

// ---------------- messages, local API, home brain, roles, persona ----------------
const M = specFile('messages.schema.json');

test('handshake fixture messages validate against messages.schema.json', () => {
  for (const f of [...hs.pairing.frames, ...hs.session.frames]) assert.equal(ref.validate(M.messages[f.message.t], f.message), null, f.message.t);
});

test('local API: discovery file, exchanges and refusals', () => {
  const f = fx('local-api.json');
  assert.equal(ref.validate(M.local_api.discovery, f.discovery.body), null);
  for (const d of f.discovery_refused) assert.notEqual(ref.validate(M.local_api.discovery, d.body), null, d.name);
  assert.equal(f.discovery.body.host, '127.0.0.1');
  for (const e of f.exchanges) {
    assert.ok(M.local_api[e.response.schema], e.name);
    assert.equal(ref.validate(M.local_api[e.response.schema], e.response.body), null, e.name);
  }
  for (const r of f.refusals) assert.equal(r.status, 403);
  assert.match('a'.repeat(64), new RegExp(f.token.pattern));
  assert.ok(f.limits.maxBodyBytes <= 16384);
  // the existing app code uses the same error names
  const names = new Set(f.exchanges.filter((e) => e.response.status >= 400).map((e) => e.response.body.error).concat(f.refusals.map((r) => r.error)));
  for (const n of names) assert.match(n, /^[a-z_]+$/);
});

test('home brain: capability and request/stream exchanges follow the schemas', () => {
  const f = fx('home-brain.json');
  for (const m of f.capabilities) assert.equal(ref.validate(M.messages[m.t], m), null, m.t);
  for (const x of f.exchanges) {
    let started = false; let stopped = false;
    for (const { dir, m } of x.messages) {
      assert.equal(ref.validate(M.messages[m.t], m), null, `${x.name}: ${m.t}`);
      assert.ok((m.t === 'brain-evt') === (dir === 's2c'), x.name);
      if (m.t === 'brain-evt') {
        if (m.ev === 'start') started = true;
        if (m.ev === 'delta') assert.ok(started, 'delta before start');
        if (m.ev === 'stop' || m.ev === 'error') { assert.ok(!stopped, 'nothing after stop'); stopped = true; if (m.ev === 'error') assert.ok(f.error_codes.includes(m.code)); }
      }
    }
    if (x.messages.length) assert.ok(stopped, x.name + ' must end with stop or error');
  }
});

test('sealed frame limits: short frames and zero secrets are refused with a clear reason (spec section 3-4)', () => {
  assert.throws(() => ref.open(Buffer.alloc(32), 0, Buffer.alloc(16)), /too short/);
  assert.throws(() => ref.frame(Buffer.alloc(4 * 1024 * 1024 + 1)), /too large/);
  const k = ref.privFromRaw(Buffer.alloc(32, 7));
  assert.throws(() => ref.dh(k, Buffer.alloc(32)), /zero/);
});

test('device roles: card rules reproduce every scenario', () => {
  for (const sc of fx('device-roles.json').scenarios) {
    const hubDev = sc.devices.find((d) => d.hub);
    const hubHasModel = hubDev.has.model;
    for (const d of sc.devices) {
      const role = sc.devices.length === 1 ? 'solo' : d.hub ? 'hub' : 'satellite';
      const cards = [];
      if (d.game_mode) cards.push('paused_game_mode');
      if (!d.has.model && !(role === 'satellite' && hubHasModel)) cards.push('add_model');
      if (!d.has.tailscale && !d.has.lan) cards.push('add_tailscale');
      if (!d.has.voice) cards.push('add_voice');
      const order = ['add_model', 'add_tailscale', 'add_voice', 'paused_game_mode'];
      cards.sort((a, b) => order.indexOf(a) - order.indexOf(b));
      assert.deepEqual({ role, cards }, sc.expected[d.name], `${sc.name} / ${d.name}`);
    }
  }
});

test('persona: sections parse, only approved sections reach the prompt', () => {
  const f = fx('persona.json');
  const p = ref.parsePersona(f.text);
  assert.deepEqual(p, { title: f.expected.title, sections: f.expected.sections });
  assert.deepEqual(ref.promptSections(p), f.expected.prompt_sections);
  const b = ref.parsePersona(f.builder_file.text);
  assert.deepEqual(b, { title: f.builder_file.expected.title, sections: f.builder_file.expected.sections });
  assert.deepEqual(ref.promptSections(b), f.builder_file.expected.prompt_sections);
  const c = f.cloud_rule; const cp = ref.parsePersona(c.text);
  assert.deepEqual(ref.promptSections(cp, { brain: 'local' }), c.local);
  assert.deepEqual(ref.promptSections(cp, { brain: 'cloud' }), c.cloud);
  assert.deepEqual(ref.promptSections(cp, { brain: 'cloud', sharePeople: true }), c.cloud_when_owner_shares_people);
  for (const s of f.sync_rule) assert.equal(ref.personaMayLeave(s.meta), s.leaves_device, JSON.stringify(s.meta));
});

test('home hub (Swift, cf15864): token derivation, whois, source classes, caps shape, error names', () => {
  const h = fx('home-hub.json');
  // token = base64url(pairKey) from the sync handshake fixture; the hub stores only sha256(token)
  const pairKey = hex(hs.pairing.pairKey);
  const token = ref.hubToken(pairKey);
  assert.match(token, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(Buffer.from(token.replace(/-/g, '+').replace(/_/g, '/') + '=', 'base64').toString('hex'), hs.pairing.pairKey);
  assert.equal(ref.sha256(Buffer.from(token)).toString('hex').length, 64);
  for (const w of h.whois) assert.deepEqual(ref.parseWhois(w.input), w.node, w.name);
  for (const c of h.source_classes) assert.equal(ref.classifySource(c.addr, { lanMode: !!c.lanMode, httpsRequiredForTailnet: !!c.httpsRequiredForTailnet }), c.result, c.addr);
  for (const k of ['ok', 'during_game_mode']) assert.equal(ref.validate(M.messages['hub-caps'], h.caps[k]), null, k);
  assert.equal(h.caps.during_game_mode.brain.serving, false);
  assert.equal(h.caps.during_game_mode.game_mode, true);
  const names = Object.keys(h.error_names);
  for (const n of names) assert.match(n, /^[a-z_]+$/);
  for (const x of h.exchanges) {
    if (x.response.body && x.response.body.error) assert.ok(names.includes(x.response.body.error), x.name);
    if (x.response.body && x.response.body.error) assert.equal(x.response.status, h.error_names[x.response.body.error], x.name);
  }
  assert.equal(h.port, 47822);
  assert.equal(h.limits.chat_per_minute, 20);
  // the earlier Node-server fixture and this one agree on the shared numbers
  const old = fx('home-brain.json').http;
  assert.equal(old.limits.chats_per_minute, h.limits.chat_per_minute);
  assert.equal(old.limits.max_body_bytes, h.limits.max_body_bytes);
  assert.equal(old.limits.max_streams, h.limits.max_streams);
  for (const n of old.error_names) assert.ok(names.includes(n), n);
});

test('home brain HTTP transport block is consistent', () => {
  const h = fx('home-brain.json').http;
  assert.equal(h.port, 47822);
  for (const x of h.exchanges) {
    if (x.response.body && x.response.body.error) assert.ok(h.error_names.includes(x.response.body.error), x.name);
    for (const l of x.response.ndjson || []) { const o = JSON.parse(l); if (o.error) assert.ok(h.error_names.includes(o.error), x.name); }
  }
  assert.ok(Object.keys(h.name_map_to_session).every((k) => h.error_names.includes(k)));
});

test('no personal data in spec files (public repo): scan for obvious markers', () => {
  const bad = [/C:\\Users\\(?!example)[A-Za-z]+/i, /\/Users\/(?!example)[a-z]+\//i, /@gmail\.com|@outlook\.com|@icloud\.com/i, /primus/i, /wokyis/i];
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
  for (const f of walk(root)) {
    if (f.endsWith('spec.test.js')) continue;
    const text = fs.readFileSync(f, 'utf8');
    for (const re of bad) assert.ok(!re.test(text), `${f} matches ${re}`);
  }
});
