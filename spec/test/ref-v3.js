// Built by Hari - MIT License
'use strict';
// Reference implementation of the Assistant spec v3 rules (spec/assistant-v3.md), written from the spec text.
// Pure functions, no I/O. The Node apps and the Swift package must give the same answers on spec/fixtures/assistant-v3.
const { validate, cmp } = require('./ref');

const cps = (s) => [...String(s)].length;
const cut = (s, n) => [...String(s)].slice(0, n).join('');

// ---------------- 2. tool manifest ----------------
const RISKS = ['read', 'write', 'destructive'];
const CONFIRMS = ['never', 'model', 'always'];
const REMOTES = ['never', 'allow', 'confirm'];
const GAME = ['run', 'pause'];
const CHANGES = ['files', 'notes', 'memory', 'settings', 'apps', 'network', 'timers', 'clipboard', 'media', 'screen', 'devices'];
const PLATFORMS = ['win', 'mac', 'ios'];
const FORBIDDEN = ['shell', 'run_command', 'exec', 'delete_file', 'permanent_delete'];
const MANIFEST_KEYS = ['manifest', 'name', 'description', 'input_schema', 'risk', 'changes', 'confirm', 'undo', 'remote', 'game_mode', 'mcp', 'platforms', 'entry', 'notes'];
const REQUIRED = ['manifest', 'name', 'description', 'input_schema', 'risk', 'changes', 'confirm', 'undo', 'remote', 'game_mode', 'mcp'];
const subset = (a, all) => Array.isArray(a) && a.every((x) => all.includes(x)) && new Set(a).size === a.length;

function validateManifest(m) {
  if (!m || typeof m !== 'object' || Array.isArray(m)) return 'manifest must be an object';
  for (const k of Object.keys(m)) if (!MANIFEST_KEYS.includes(k)) return 'unknown field: ' + k;
  for (const k of REQUIRED) if (!(k in m)) return 'missing ' + k;
  if (m.manifest !== 3) return 'manifest must be 3';
  if (typeof m.name !== 'string' || !/^[a-z][a-z_]{1,39}$/.test(m.name)) return 'bad name';
  if (FORBIDDEN.includes(m.name)) return 'forbidden name';
  if (typeof m.description !== 'string' || cps(m.description) < 1 || cps(m.description) > 300) return 'bad description';
  const s = m.input_schema;
  if (!s || s.type !== 'object' || s.additionalProperties !== false || !s.properties || typeof s.properties !== 'object') return 'input_schema must be a closed object schema';
  if (!RISKS.includes(m.risk)) return 'bad risk';
  if (!subset(m.changes, CHANGES)) return 'bad changes';
  if (!CONFIRMS.includes(m.confirm)) return 'bad confirm';
  if (!REMOTES.includes(m.remote)) return 'bad remote';
  if (!GAME.includes(m.game_mode)) return 'bad game_mode';
  if (typeof m.mcp !== 'boolean') return 'mcp must be boolean';
  if ('platforms' in m && (!subset(m.platforms, PLATFORMS) || !m.platforms.length)) return 'bad platforms';
  if ('entry' in m && (typeof m.entry !== 'string' || !/^[a-z0-9_-]+\.js$/.test(m.entry))) return 'bad entry';
  if (m.undo !== null && (!m.undo || typeof m.undo !== 'object' || Object.keys(m.undo).join() !== 'kind' || !/^[a-z_]{3,40}$/.test(m.undo.kind))) return 'bad undo';
  // cross-field rules (section 2.2)
  if (m.risk === 'read' && (m.changes.length || m.undo !== null)) return 'a read tool changes nothing and has no undo';
  if (m.risk === 'read' && m.confirm === 'model') return 'a read tool confirms never or always';
  if (m.risk !== 'read' && !m.changes.length) return 'a write or destructive tool must say what it changes';
  if (m.risk === 'destructive' && m.confirm !== 'always') return 'a destructive tool always confirms';
  if (m.changes.includes('network') && m.confirm !== 'always') return 'a tool that sends always confirms';
  if (m.changes.includes('settings') && m.confirm === 'never') return 'a tool that changes settings confirms';
  if (m.confirm === 'always' && m.remote === 'allow') return 'a tool that always confirms is remote confirm or never';
  if (m.name !== 'undo_action' && m.risk === 'write' && m.undo === null && m.confirm === 'never' && m.changes.some((c) => c === 'files' || c === 'memory' || c === 'notes')) return 'a write to files, notes or memory needs undo or a confirm';
  return null;
}

// v1 tools.json entry -> the v3 defaults (section 2.3).
function upgradeV1(t) {
  const destructive = t.effect === 'destructive';
  return {
    risk: t.effect, undo: t.undoable ? { kind: t.undo_kind } : null,
    game_mode: t.pauses_in_game_mode ? 'pause' : 'run',
    confirm: destructive ? 'always' : 'never',
    remote: destructive ? 'confirm' : t.effect === 'read' ? 'allow' : 'never',
  };
}

// Does this call need a confirm card? origin: owner | brain | remote.
function needsConfirm(m, origin) {
  if (m.confirm === 'always') return true;
  if (origin === 'remote') return m.remote === 'confirm';
  return m.confirm === 'model' && origin === 'brain';
}
const mcpName = (n) => 'mcp__assistant__' + n;
const mcpList = (manifests) => manifests.filter((m) => m.mcp).map((m) => mcpName(m.name)).sort(cmp);

// ---------------- 3. memory v3 ----------------
const GROUPS = ['people', 'places', 'work', 'devices', 'likes', 'other'];
function tokens(s, stop) {
  const out = new Set();
  for (let w of String(s).toLowerCase().match(/[\p{L}\p{N}]+/gu) || []) {
    if (cps(w) > 3 && w.endsWith('s')) w = w.slice(0, -1);
    if (cps(w) < 2 || stop.has(w)) continue;
    out.add(w);
  }
  return out;
}
function autoGroup(fact, cues, stop) {
  const t = tokens(fact, stop);
  for (const g of GROUPS) for (const c of cues[g] || []) if (t.has(c)) return g;
  return 'other';
}
const byNewest = (a, b) => (a.date !== b.date ? (a.date < b.date ? 1 : -1) : cmp(a.fact, b.fact));
const scoreAll = (facts, q, stop) => facts.map((f) => { let s = 0; for (const w of tokens(f.fact, stop)) if (q.has(w)) s++; return { f, s }; });
function pick(facts, ask, { n = 20, fill = 5, brain = 'local', stop }) {
  const q = tokens(ask, stop);
  const scored = scoreAll(facts.filter((f) => !(brain === 'cloud' && f.local_only)), q, stop);
  const hit = scored.filter((x) => x.s > 0).sort((a, b) => b.s - a.s || byNewest(a.f, b.f)).slice(0, n).map((x) => x.f);
  if (hit.length < fill) for (const x of scored.filter((y) => y.s === 0).map((y) => y.f).sort(byNewest)) { if (hit.length >= fill) break; hit.push(x); }
  return hit;
}
function resolveForget(query, facts, { last = null, stop }) {
  const q = tokens(query, stop);
  if (!q.size) return last ? { result: 'one', fact: last } : { result: 'none' };
  const scored = scoreAll(facts, q, stop).filter((x) => x.s > 0).sort((a, b) => b.s - a.s || byNewest(a.f, b.f));
  if (!scored.length) return { result: 'none' };
  const top = scored.filter((x) => x.s === scored[0].s);
  return top.length === 1 ? { result: 'one', fact: top[0].f.fact } : { result: 'ask', facts: top.slice(0, 5).map((x) => x.f.fact) };
}
function summary(facts) {
  const groups = {}; for (const g of GROUPS) groups[g] = 0;
  for (const f of facts) groups[GROUPS.includes(f.group) ? f.group : 'other']++;
  return { total: facts.length, groups, newest: [...facts].sort(byNewest).slice(0, 5).map((f) => f.fact) };
}
const bulkFacts = (b) => Array.from({ length: b.count }, (_, i) => ({
  fact: b.template.replace('{i}', i).replace('{topic}', b.topics[i % b.topics.length]),
  source: 'owner', date: `2026-${String((i % 12) + 1).padStart(2, '0')}-${String((i % 28) + 1).padStart(2, '0')}`, group: 'other',
}));

// ---------------- 4. persona layers ----------------
const CAPS = { base: 800, pack: 2000, profile: 4000, total: 6000 };
const TONES = ['friendly', 'calm', 'no-nonsense', 'custom'];
const PACK_KEYS = ['pack', 'id', 'name', 'tone', 'tone_text', 'roast', 'voice', 'dos', 'donts', 'greeting', 'author', 'licence'];
const FACT_LINE = /^- (.+) \(source: (claude|local|owner), date: (\d{4}-\d{2}-\d{2})\)\s*$/;
const SECRET = /(password|passwd|api[_-]?key|secret|token)[ \t]*[:=]|\d(?:[ -]?\d){12,}/i;
const EMAIL = /[^\s@]+@[^\s@]+\.[^\s@]+/;
const PHONE = /\+?\d[\d ()-]{7,}\d/;
const cleanName = (s) => cut(String(s || '').replace(/[^\p{L}\p{N} '._-]/gu, '').trim(), 30);
function packText(p) {
  const lines = ['Tone: ' + (p.tone === 'custom' ? p.tone_text : p.tone) + (p.roast ? ', light roast allowed.' : ', no roasts.')];
  if (p.dos && p.dos.length) lines.push('Do:', ...p.dos.map((d) => '- ' + d));
  if (p.donts && p.donts.length) lines.push("Don't:", ...p.donts.map((d) => '- ' + d));
  return lines.join('\n');
}
function validatePack(p) {
  if (!p || typeof p !== 'object' || Array.isArray(p)) return 'pack must be an object';
  for (const k of Object.keys(p)) if (!PACK_KEYS.includes(k)) return 'unknown field: ' + k;
  if (p.pack !== 1) return 'pack must be 1';
  if (typeof p.id !== 'string' || !/^[a-z0-9][a-z0-9-]{1,39}$/.test(p.id)) return 'bad id';
  if (typeof p.name !== 'string' || !p.name || cleanName(p.name) !== p.name) return 'bad name';
  if (!TONES.includes(p.tone)) return 'bad tone';
  if ((p.tone === 'custom') !== (typeof p.tone_text === 'string')) return 'tone_text only with tone custom';
  if (typeof p.roast !== 'boolean') return 'roast must be boolean';
  const texts = [];
  if (p.tone === 'custom') { if (cps(p.tone_text) < 1 || cps(p.tone_text) > 300 || /[\r\n]/.test(p.tone_text)) return 'bad tone_text'; texts.push(p.tone_text); }
  for (const k of ['dos', 'donts']) {
    if (!(k in p)) continue;
    if (!Array.isArray(p[k]) || p[k].length > 12) return 'bad ' + k;
    for (const d of p[k]) { if (typeof d !== 'string' || cps(d) < 1 || cps(d) > 200 || /[\r\n]/.test(d)) return 'bad ' + k + ' line'; texts.push(d); }
  }
  for (const k of ['greeting', 'author', 'licence']) if (k in p) { if (typeof p[k] !== 'string' || cps(p[k]) > 200 || /[\r\n]/.test(p[k])) return 'bad ' + k; texts.push(p[k]); }
  if ('voice' in p) {
    const v = p.voice;
    if (!v || typeof v !== 'object' || Array.isArray(v) || Object.keys(v).some((k) => !['rate', 'pitch', 'hint'].includes(k))) return 'bad voice';
    for (const k of ['rate', 'pitch']) if (k in v && (typeof v[k] !== 'number' || v[k] < 0.5 || v[k] > 2)) return 'bad voice ' + k;
    if ('hint' in v) { if (typeof v.hint !== 'string' || cps(v.hint) > 60) return 'bad voice hint'; texts.push(v.hint); }
  }
  for (const t of texts) {
    if (FACT_LINE.test(t) || FACT_LINE.test('- ' + t)) return 'a pack must not hold a fact line';
    if (SECRET.test(t)) return 'a pack must not hold a secret';
    if (EMAIL.test(t) || PHONE.test(t)) return 'a pack must not hold contact details';
  }
  if (cps(packText(p)) > CAPS.pack) return 'pack text over the cap';
  return null;
}
const sortKeys = (v) => (Array.isArray(v) ? v.map(sortKeys) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort(cmp).map((k) => [k, sortKeys(v[k])])) : v);
const exportPack = (p) => JSON.stringify(sortKeys(p), null, 2) + '\n';

// The ordered layers of the persona part of the system prompt, their sizes in code points, and what was left out.
function compilePersona({ base, tone, pack = null, sections = [], brain = 'local', share_people = false, on_hub = true }) {
  const blocks = [{ layer: 'default', text: cut(base, CAPS.base) }];
  blocks.push(pack ? { layer: 'pack', text: packText(pack) } : { layer: 'default-tone', text: tone });
  const used = blocks.reduce((n, b) => n + cps(b.text), 0);
  const room = Math.max(0, Math.min(CAPS.profile, CAPS.total - used));
  const dropped = []; const kept = []; let size = 0; let full = false;
  for (const s of on_hub ? sections : []) {
    if (s.status !== 'approved') continue;
    if (s.name === 'People' && brain === 'cloud' && !share_people) { dropped.push({ name: s.name, why: 'cloud' }); continue; }
    const text = `## ${s.name}\n${s.body}`;
    const add = cps(text) + (kept.length ? 2 : 0);
    if (full || size + add > room) {
      if (!kept.length && !full && room > 0) { kept.push(cut(text, room)); size = room; dropped.push({ name: s.name, why: 'cut' }); } else dropped.push({ name: s.name, why: 'cap' });
      full = true; continue;
    }
    kept.push(text); size += add;
  }
  if (kept.length) blocks.push({ layer: 'profile', text: kept.join('\n\n') });
  blocks.push({ layer: 'safety', text: '' });
  return { layers: blocks.map((b) => b.layer), sizes: blocks.map((b) => cps(b.text)), dropped, total: blocks.reduce((n, b) => n + cps(b.text), 0) };
}

// ---------------- 5. device actions ----------------
const GAME_MODE_REMOTE_OK = ['game_mode', 'set_game_mode', 'system_stats'];
const ID26 = /^[A-Z2-7]{26}$/;
// req: {from, target, tool, input, request_id}. st: the TARGET device's own state. Returns {status, code?, confirm?}.
function decideDeviceAction(req, st) {
  const no = (status, code) => ({ status, code });
  if (!req || !st.paired.includes(req.from)) return no(401, 'not_paired');
  if (!st.control_on) return no(403, 'control_off');
  if (typeof req.tool !== 'string' || typeof req.target !== 'string' || !ID26.test(String(req.request_id)) || !req.input || typeof req.input !== 'object' || Array.isArray(req.input)) return no(400, 'bad_request');
  if (req.target !== st.id && !(req.target === 'hub' && st.role === 'hub')) return no(404, 'unknown_target');
  const m = st.manifests.find((x) => x.name === req.tool);
  if (!m) return no(404, 'unknown_tool');
  if (m.remote === 'never') return no(403, 'tool_not_remote');
  if (st.game_mode && !GAME_MODE_REMOTE_OK.includes(req.tool)) return no(403, 'game_mode');
  if (validate(m.input_schema, req.input) !== null) return no(400, 'bad_request');
  if (req.tool === 'open_app' && !st.apps.includes(req.input.name)) return no(403, 'app_not_allowed');
  if (st.seen.includes(req.request_id)) return { status: 200, replay: true };
  if (needsConfirm(m, 'remote')) {
    if (st.answer === 'yes') return { status: 200, confirm: true };
    return st.answer === 'no' ? { status: 403, code: 'denied_by_user', confirm: true } : { status: 408, code: 'confirm_timeout', confirm: true };
  }
  return { status: 200, confirm: false };
}

// ---------------- 6. handoff ----------------
const OFFER_MS = 600000;
const HLC = /^\d{15}-[0-9a-f]{4}-[0-9a-f]{1,32}$/;
function validateConversation(c) {
  if (!c || typeof c !== 'object' || Object.keys(c).sort().join() !== 'id,started,turns,updated,v') return 'bad conversation fields';
  if (c.v !== 3 || !ID26.test(c.id) || !HLC.test(c.started) || !HLC.test(c.updated)) return 'bad conversation header';
  if (!Array.isArray(c.turns) || c.turns.length > 50) return 'bad turns';
  for (const t of c.turns) {
    if (!t || Object.keys(t).sort().join() !== 'at,device,role,speaker,text,via') return 'bad turn fields';
    if (!HLC.test(t.at) || !['user', 'assistant'].includes(t.role) || !['voice', 'typed'].includes(t.via)) return 'bad turn';
    if (typeof t.device !== 'string' || !/^[0-9a-f]{1,32}$/.test(t.device)) return 'bad turn device';
    if (typeof t.text !== 'string' || cps(t.text) < 1 || cps(t.text) > 8000) return 'bad turn text';
    if (t.speaker !== null && t.speaker !== t.device) return 'only the pressed device speaks';
    if (t.speaker !== null && (t.role !== 'assistant' || t.via !== 'voice')) return 'only a voice reply is spoken';
    if (t.at.split('-')[2] !== t.device) return 'turn stamp must come from the turn device';
  }
  return null;
}
const hlcMs = (s) => Number(String(s).slice(0, 15));
function mergeTurns(a, b) {
  const m = new Map(); for (const t of [...a, ...b]) m.set(t.at, t);
  return [...m.values()].sort((x, y) => cmp(x.at, y.at)).slice(-50);
}
// Which conversation does device `me` offer as "Continue from <device>"? null = no card.
function offer(convs, me, nowMs, on = true) {
  if (!on) return null;
  let best = null;
  for (const c of convs) {
    if (!c.turns.length || nowMs - hlcMs(c.updated) > OFFER_MS || hlcMs(c.updated) - nowMs > 60000) continue;
    if (!best || cmp(c.updated, best.updated) > 0) best = c;
  }
  if (!best) return null;
  const last = best.turns[best.turns.length - 1];
  return last.device === me ? null : { id: best.id, from: last.device };
}
// Which device speaks the reply to a user turn? Only the one that was pressed, and only for voice.
const speakerFor = (userTurn) => (userTurn.via === 'voice' ? userTurn.device : null);

// ---------------- 7. voice events ----------------
const VOICE_TYPES = ['press', 'release', 'partial', 'final', 'speak_start', 'speak_stop', 'barge_in', 'cancel', 'error'];
const SOURCES = ['hotkey', 'orb', 'tray', 'phone_button', 'action_button', 'dock_touch', 'shortcut', 'keyboard_key'];
const MAX_HOLD_MS = 60000;
function validateVoice(events) {
  let st = 'idle'; let seq = 0; let t = -1; let turn = 0; let pressAt = 0; let barged = false; let speaking = null;
  for (const e of events) {
    if (!e || e.v !== 3 || !VOICE_TYPES.includes(e.type)) return 'unknown event type';
    if (e.seq !== ++seq) return 'seq must go up by one';
    if (!Number.isInteger(e.t_ms) || e.t_ms < t) return 't_ms must not go back';
    t = e.t_ms;
    if (e.type === 'press') {
      if (!SOURCES.includes(e.source)) return 'press needs a known source';
      if (st === 'listening' || st === 'finalizing') return 'press while the mic is open';
      if (st === 'speaking') return 'stop speech before the next press';
      if (st === 'thinking' && !barged) return 'press during a reply needs barge_in first';
      if (e.turn !== ++turn) return 'turn must go up by one on press';
      st = 'listening'; pressAt = e.t_ms; barged = false; continue;
    }
    if (e.turn !== turn || turn === 0) return 'event outside a pressed turn';
    switch (e.type) {
      case 'partial':
        if (st !== 'listening' && st !== 'finalizing') return 'partial with the mic closed';
        if (typeof e.text !== 'string') return 'partial needs text';
        break;
      case 'release':
        if (st !== 'listening') return 'release without press';
        if (!['key', 'press', 'vad', 'timeout'].includes(e.by)) return 'release needs by';
        if (e.t_ms - pressAt > MAX_HOLD_MS) return 'mic open longer than 60 s';
        st = 'finalizing'; break;
      case 'final':
        if (st !== 'finalizing') return 'final before release';
        if (typeof e.text !== 'string') return 'final needs text';
        st = e.text.trim() ? 'thinking' : 'idle'; break;
      case 'speak_start':
        if (st !== 'thinking' || barged) return 'speak_start out of place';
        if (!Number.isInteger(e.sentence) || e.sentence < 0) return 'speak_start needs sentence';
        speaking = e.sentence; st = 'speaking'; break;
      case 'speak_stop':
        if (st !== 'speaking' || e.sentence !== speaking) return 'speak_stop without speak_start';
        if (!['done', 'barge_in', 'cancel', 'error'].includes(e.reason)) return 'speak_stop needs reason';
        if (barged !== (e.reason === 'barge_in')) return 'reason barge_in goes with a barge_in event';
        st = barged || (e.reason === 'done' && e.last !== true) ? 'thinking' : 'idle'; break;
      case 'barge_in':
        if (st !== 'thinking' && st !== 'speaking') return 'barge_in with nothing to stop';
        if (barged) return 'barge_in twice';
        barged = true; break;
      default: // cancel, error
        if (st === 'idle') return e.type + ' while idle';
        if (st === 'speaking') return 'stop speech before ' + e.type;
        st = 'idle'; barged = false;
    }
  }
  if (st === 'listening' || st === 'finalizing') return 'ends with the mic open';
  if (st === 'speaking') return 'ends while speaking';
  if (barged) return 'barge_in must be followed by press';
  return null;
}

module.exports = { cps, validateManifest, upgradeV1, needsConfirm, mcpName, mcpList, RISKS, CONFIRMS, REMOTES, CHANGES, FORBIDDEN,
  GROUPS, tokens, autoGroup, pick, resolveForget, summary, bulkFacts,
  CAPS, validatePack, exportPack, packText, compilePersona, cleanName,
  decideDeviceAction, GAME_MODE_REMOTE_OK, validateConversation, mergeTurns, offer, speakerFor, OFFER_MS,
  VOICE_TYPES, SOURCES, validateVoice, MAX_HOLD_MS };
