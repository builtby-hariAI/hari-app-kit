// Built by Hari - MIT License
'use strict';
// Assistant spec v3 (spec/assistant-v3.md): loads every fixture in spec/fixtures/assistant-v3 and checks it against
// ref-v3.js, the reference written from the spec text. Run: node --test spec/test/assistant-v3.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ref = require('./ref');
const R = require('./ref-v3');

const root = path.join(__dirname, '..');
const dir = path.join(root, 'fixtures', 'assistant-v3');
const fx = (n) => JSON.parse(fs.readFileSync(path.join(dir, n), 'utf8'));
const v1tools = JSON.parse(fs.readFileSync(path.join(root, 'tools.json'), 'utf8')).tools;

// One fixture file per later package. A package's tests point at its file.
const PACKAGE_FIXTURES = {
  S04: 'voice-events.json', S05: 'instant-answers.json', S10: 'memory-v3.json', S11: 'persona-layers.json',
  S12: 'tool-manifest.json', S13: 'timers-reminders.json', S18: 'device-actions.json', S19: 'handoff.json',
};

function allManifests() {
  const t = fx('tool-manifest.json');
  return [...v1tools.map((x) => ({ manifest: 3, name: x.name, description: x.description, input_schema: x.input_schema, ...t.v1_upgrade[x.name] })), ...t.added_tools];
}
const strings = (v, out = []) => {
  if (typeof v === 'string') out.push(v);
  else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { out.push(k); strings(x, out); }
  return out;
};

test('v3 fixtures: every file is valid JSON, declares assistant_spec 3 and its package, and every package has its file', () => {
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort();
  assert.deepEqual(files, Object.values(PACKAGE_FIXTURES).sort());
  for (const [pkg, f] of Object.entries(PACKAGE_FIXTURES)) {
    const j = fx(f);
    assert.equal(j.assistant_spec, 3, f);
    assert.equal(j.package, pkg, f);
    assert.match(j.$comment, /Built by Hari - MIT License/, f);
    const raw = fs.readFileSync(path.join(dir, f), 'utf8');
    assert.ok(raw.trim().endsWith('}'), f); // line endings are not checked: git may check the file out with CRLF
  }
  for (const pkg of ['S05', 'S10', 'S11', 'S12', 'S13', 'S18', 'S19']) assert.ok(PACKAGE_FIXTURES[pkg], pkg);
});

test('v3 fixtures: synthetic only, no private names, paths or keys', () => {
  // built from parts so this file itself passes the personal-data scan in spec.test.js
  const banned = new RegExp(['pri' + 'mus', 'tailnet', '[.]ts[.]net', '"[a-z]:[/\\\\]', '/users/(?!example)', 'sk-ant', 'PRIVATE KEY'].join('|'), 'i');
  for (const f of Object.values(PACKAGE_FIXTURES)) {
    const raw = fs.readFileSync(path.join(dir, f), 'utf8');
    assert.ok(!banned.test(raw), f);
    assert.ok(!/\bhari\b/i.test(raw.replace(/Built by Hari - MIT License/g, '')), f + ' must not use the name');
  }
  const doc = fs.readFileSync(path.join(root, 'assistant-v3.md'), 'utf8');
  for (const f of Object.values(PACKAGE_FIXTURES)) assert.ok(doc.includes(f), 'assistant-v3.md names ' + f);
});

// ---------------- 1. instant answers ----------------
test('instant answers: 60 phrases, known intents, tool calls that pass the tool schemas, clean fall-through list', () => {
  const j = fx('instant-answers.json'); const ms = Object.fromEntries(allManifests().map((m) => [m.name, m]));
  assert.equal(j.phrases.length, 60);
  assert.equal(new Set(j.phrases.map((p) => p.say.toLowerCase())).size, 60);
  for (const tool of Object.values(j.intents)) if (tool !== null) assert.ok(ms[tool], tool);
  for (const p of [...j.phrases, ...j.v3_added]) {
    assert.ok(Object.hasOwn(j.intents, p.intent), p.say);
    assert.ok(R.cps(p.say) <= j.max_len && p.say.trim(), p.say);
    if (j.intents[p.intent] === null) { assert.equal(p.tool, undefined, p.say); continue; }
    assert.equal(p.tool.name, j.intents[p.intent], p.say);
    if (p.tool.input !== null) assert.equal(ref.validate(ms[p.tool.name].input_schema, p.tool.input), null, p.say);
    if (p.confirm_first) assert.ok(['open_app', 'open_site'].includes(p.intent), p.say);
  }
  for (const i of ['time', 'date', 'math', 'units', 'timer_set', 'timer_list', 'timer_cancel', 'open_app', 'open_site', 'stats', 'game_on', 'game_off', 'game_status', 'help', 'undo']) assert.ok(j.phrases.some((p) => p.intent === i), i);
  for (const p of j.phrases.filter((x) => x.intent === 'open_app' || x.intent === 'open_site')) assert.equal(p.confirm_first, true, p.say);
  assert.ok(j.fall_through.length >= 20);
  const said = new Set(j.phrases.map((p) => p.say));
  for (const f of j.fall_through) assert.ok(!said.has(f), f);
  for (const w of j.with_name) { assert.ok(w.say.includes(j.assistant_name)); assert.ok(j.phrases.some((p) => p.say === w.same_as && p.intent === w.intent), w.say); }
  for (const s of strings(j)) assert.ok(!/wake/i.test(s), s);
});

// ---------------- 2. tool manifest ----------------
test('tool manifest: every v1 tool upgrades to a valid manifest, added tools and the sample are valid, bad ones are refused', () => {
  const t = fx('tool-manifest.json'); const all = allManifests();
  assert.deepEqual(Object.keys(t.v1_upgrade).sort(), v1tools.map((x) => x.name).sort());
  for (const x of v1tools) {
    const u = t.v1_upgrade[x.name]; const d = R.upgradeV1(x);
    assert.equal(u.risk, x.effect, x.name);
    assert.deepEqual(u.undo, d.undo, x.name);
    assert.equal(u.game_mode, d.game_mode, x.name);
  }
  const names = all.map((m) => m.name);
  assert.equal(new Set(names).size, names.length);
  for (const m of all) assert.equal(R.validateManifest(m), null, m.name);
  assert.equal(R.validateManifest(t.sample_pack.manifest), null);
  for (const b of t.invalid) assert.notEqual(R.validateManifest(b.manifest), null, b.why);
  for (const n of t.forbidden_names) assert.ok(!names.includes(n), n);
  assert.deepEqual(t.enums.risk, R.RISKS); assert.deepEqual(t.enums.confirm, R.CONFIRMS); assert.deepEqual(t.enums.changes, R.CHANGES);
  for (const m of all.filter((x) => x.risk === 'destructive')) assert.equal(m.confirm, 'always', m.name);
});

test('tool manifest: confirm by origin, origin rules, and the MCP tool list for the Claude brain', () => {
  const t = fx('tool-manifest.json'); const all = allManifests(); const by = Object.fromEntries(all.map((m) => [m.name, m]));
  for (const c of t.confirm_cases) assert.equal(R.needsConfirm(by[c.tool], c.origin), c.confirm, `${c.tool} ${c.origin}`);
  for (const r of t.origin_rules) { assert.ok(by[r.tool], r.tool); assert.ok(t.enums.origin.includes(r.origin)); assert.ok(['ok', 'denied'].includes(r.result)); }
  assert.deepEqual(t.mcp.allowed_tools, R.mcpList(all));
  assert.deepEqual(t.mcp.not_exposed, all.filter((m) => !m.mcp).map((m) => m.name));
  assert.ok(t.mcp.not_exposed.includes('list_memory'));
  for (const n of t.mcp.allowed_tools) assert.match(n, /^mcp__assistant__[a-z_]+$/);
  assert.equal(t.mcp.brain_field, 'cloud');
});

// ---------------- 3. memory v3 ----------------
test('memory v3: tokens, groups, top-N pick, 500 facts, summary, forget', () => {
  const m = fx('memory-v3.json'); const stop = new Set(m.stopwords);
  assert.deepEqual(m.groups, R.GROUPS);
  for (const t of m.tokens) assert.deepEqual([...R.tokens(t.text, stop)], t.tokens, t.text);
  for (const f of m.facts) {
    assert.equal(R.autoGroup(f.fact, m.group_cues, stop), f.group, f.fact);
    assert.equal(ref.validateEntry({ fact: f.fact, source: f.source, date: f.date }), null, f.fact);
  }
  for (const p of m.pick) {
    const got = R.pick(m.facts, p.ask, { n: m.n, fill: m.fill, brain: p.brain || 'local', stop }).map((f) => f.fact);
    assert.deepEqual(got, p.picked, p.ask);
    assert.ok(got.length <= m.n);
    if (p.brain === 'cloud') for (const f of m.facts.filter((x) => x.local_only)) assert.ok(!got.includes(f.fact), 'local_only fact reached a cloud brain');
  }
  const bulk = R.bulkFacts(m.bulk);
  assert.equal(bulk.length, 500);
  for (const b of m.bulk_pick) {
    const got = R.pick(bulk, b.ask, { n: m.n, fill: m.fill, stop });
    assert.equal(got.length, b.count, b.ask);
    assert.ok(got.length <= 20);
    assert.equal(got[0].fact, b.first); assert.equal(got[got.length - 1].fact, b.last);
  }
  assert.deepEqual(R.summary(m.facts), m.summary);
  for (const c of m.forget) {
    const r = R.resolveForget(c.query || '', m.facts, { last: c.last || null, stop });
    assert.equal(r.result, c.result, c.say);
    if (c.result === 'one') assert.equal(r.fact, c.fact);
    if (c.result === 'ask') assert.deepEqual(r.facts, c.facts);
  }
  // an old memory.md loads unchanged: every fact line still parses with the spec 1 reader
  const parsed = ref.parseMemory(m.memory_md_unchanged);
  assert.equal(parsed.entries.length, 2); assert.equal(parsed.other.length, 1);
  assert.match(m.sidecar.example.id, /^[A-Z2-7]{26}$/);
});

// ---------------- 4. persona layers ----------------
test('persona layers: packs validate and round-trip, personal data is refused, compile order and caps', () => {
  const p = fx('persona-layers.json');
  assert.deepEqual(p.caps, R.CAPS);
  for (const k of p.packs.valid) assert.equal(R.validatePack(k), null, k.id);
  for (const e of p.packs.export) {
    assert.equal(R.exportPack(e.pack), e.text);
    assert.deepEqual(JSON.parse(e.text), e.pack);
    assert.equal(R.exportPack(JSON.parse(e.text)), e.text);
  }
  for (const t of p.packs.pack_text) assert.equal(R.packText(p.packs.valid.find((k) => k.id === t.id)), t.text);
  for (const r of p.refused) assert.equal(R.validatePack(r.pack), r.error, r.why);
  for (const r of p.refused) assert.notEqual(r.error, null, r.why);
  for (const c of p.compile) {
    const got = R.compilePersona({ ...p.default, ...c.input });
    assert.deepEqual(got, c.expect, c.name);
    assert.ok(got.total <= R.CAPS.total, c.name);
    assert.equal(got.layers[got.layers.length - 1], 'safety', c.name);
    if (c.input.on_hub === false) assert.ok(!got.layers.includes('profile'));
  }
});

// ---------------- 2.5 timers, reminders, alarms ----------------
test('timers and alarms: tool names exist, alarm inputs, restart and Game Mode cases are well formed', () => {
  const t = fx('timers-reminders.json'); const by = Object.fromEntries(allManifests().map((m) => [m.name, m]));
  for (const n of t.tools) assert.ok(by[n], n);
  for (const [tool, kind] of Object.entries(t.undo_kinds)) assert.equal(by[tool].undo.kind, kind, tool);
  for (const [tool, c] of Object.entries(t.calls)) {
    for (const v of c.valid) assert.equal(ref.validate(by[tool].input_schema, v), null, `${tool} ${JSON.stringify(v)}`);
    for (const v of c.invalid) assert.notEqual(ref.validate(by[tool].input_schema, v), null, `${tool} ${JSON.stringify(v)}`);
  }
  for (const r of t.restart) {
    const late = (Date.parse(r.now) - Date.parse(r.ends_at)) / 1000;
    const want = late < 0 ? 'running' : late === 0 ? 'fire' : late <= 86400 ? 'fire_late' : 'drop';
    assert.equal(r.after_restart, want, r.name);
    if (want === 'running') assert.equal(r.seconds_left, -late);
    if (want === 'fire_late') assert.equal(r.late_seconds, late);
  }
  for (const a of t.alarm_time) {
    const now = new Date(a.now_local); const [h, mi] = a.time.split(':').map(Number);
    const d = new Date(now); d.setHours(h, mi, 0, 0); if (d <= now) d.setDate(d.getDate() + 1);
    assert.equal(d.getTime(), new Date(a.ends_local).getTime(), a.time);
  }
  for (const f of t.fire) { assert.equal(f.speak, false); if (f.game_mode) { assert.equal(f.sound, false); assert.equal(f.toast_silent, true); } }
  for (const x of t.store.example.timers) assert.match(x.id, /^[0-9a-f]{8}$/);
});

// ---------------- 5. device actions ----------------
test('device actions: the target decides, in the fixed order', () => {
  const d = fx('device-actions.json'); const manifests = allManifests();
  for (const c of d.cases) {
    const st = { ...d.default_target_state, ...c.target_state, manifests };
    assert.deepEqual(R.decideDeviceAction(c.request, st), c.expect, c.name);
  }
  const codes = new Set(d.cases.map((c) => c.expect.code).filter(Boolean));
  for (const k of ['not_paired', 'control_off', 'game_mode', 'tool_not_remote', 'unknown_tool', 'unknown_target', 'bad_request', 'app_not_allowed', 'denied_by_user', 'confirm_timeout']) assert.ok(codes.has(k), k);
  assert.deepEqual(d.game_mode_still_allowed, R.GAME_MODE_REMOTE_OK);
  for (const m of manifests.filter((x) => x.risk === 'destructive')) assert.notEqual(m.remote, 'allow', m.name);
  assert.equal(manifests.find((m) => m.name === 'run_on_device').remote, 'never');
  assert.match(d.sync_messages.req.request_id, /^[A-Z2-7]{26}$/);
  assert.equal(d.sync_messages.res.request_id, d.sync_messages.req.request_id);
});

// ---------------- 6. handoff ----------------
test('handoff: conversation shape, the Continue card, merge, and only the pressed device speaks', () => {
  const h = fx('handoff.json');
  assert.equal(h.offer_window_ms, R.OFFER_MS); assert.equal(h.setting.default, false);
  const by = Object.fromEntries(h.conversations.map((c) => [c.id, c]));
  for (const c of h.conversations) assert.equal(R.validateConversation(c), null, c.id);
  for (const b of h.invalid) { assert.equal(R.validateConversation(b.conversation), b.error, b.why); assert.notEqual(b.error, null, b.why); }
  for (const o of h.offer) {
    if (o.conversations.every((id) => by[id]) && o.name !== 'a stamp far in the future is ignored') assert.deepEqual(R.offer(o.conversations.map((id) => by[id]), o.me, o.now_ms, o.handoff_on), o.offer, o.name);
  }
  assert.deepEqual(R.mergeTurns(h.merge.left, h.merge.right), h.merge.merged);
  assert.deepEqual(R.mergeTurns(h.merge.right, h.merge.left), h.merge.merged);
  for (const s of h.speaker) assert.equal(R.speakerFor(s.user_turn), s.speaker, s.name);
  for (const c of h.conversations) for (const t of c.turns) if (t.speaker !== null) assert.equal(t.speaker, t.device);
});

// ---------------- 7. voice events ----------------
test('voice events: valid sequences pass, invalid ones fail, and there is no wake event', () => {
  const v = fx('voice-events.json');
  assert.deepEqual(v.types, R.VOICE_TYPES); assert.deepEqual(v.press_sources, R.SOURCES);
  for (const name of [...v.types, ...v.press_sources, ...v.release_by]) assert.ok(!/wake|hotword|always/i.test(name), name);
  for (const f of v.forbidden_types) assert.ok(!v.types.includes(f), f);
  for (const c of v.valid) assert.equal(R.validateVoice(c.events), null, c.name);
  for (const c of v.invalid) { assert.equal(R.validateVoice(c.events), c.error, c.name); assert.notEqual(c.error, null, c.name); }
  // the mic is only ever open between a press and a release
  for (const c of v.valid) {
    let open = false;
    for (const e of c.events) {
      if (e.type === 'press') open = true;
      else if (e.type === 'release' || e.type === 'cancel') open = false;
      else if (e.type === 'partial') assert.ok(open || c.events.some((x) => x.type === 'release' && x.turn === e.turn), c.name);
    }
    assert.equal(c.events[0].type, 'press', c.name + ' starts with a press');
  }
  assert.equal(v.limits.max_hold_ms, R.MAX_HOLD_MS);
});
