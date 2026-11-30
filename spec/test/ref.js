// Built by Hari - MIT License
'use strict';
// Reference implementation of the spec rules, written only from the spec text, using node:crypto.
// The Node apps and the Swift package must give the same answers on spec/fixtures.
// Used by the tests as an independent check, and as a fallback when the app code is not on this disk.
const crypto = require('node:crypto');

const PROTO = 'hariai-sync/1';
const SPKI_PREFIX = Buffer.from('302a300506032b656e032100', 'hex');
const PKCS8_PREFIX = Buffer.from('302e020100300506032b656e04220420', 'hex');

// ---- crypto ----
const privFromRaw = (raw) => crypto.createPrivateKey({ key: Buffer.concat([PKCS8_PREFIX, raw]), format: 'der', type: 'pkcs8' });
const pubRaw = (priv) => crypto.createPublicKey(priv).export({ type: 'spki', format: 'der' }).subarray(-32);
const dh = (priv, rawPub) => {
  let s;
  try { s = crypto.diffieHellman({ privateKey: priv, publicKey: crypto.createPublicKey({ key: Buffer.concat([SPKI_PREFIX, rawPub]), format: 'der', type: 'spki' }) }); } catch (e) { throw new Error('zero or invalid shared secret: ' + e.message); }
  if (s.every((b) => b === 0)) throw new Error('zero shared secret refused');
  return s;
};
const hkdf = (ikm, salt, info, len = 32) => Buffer.from(crypto.hkdfSync('sha256', ikm, salt, info, len));
const hmac = (key, ...parts) => { const h = crypto.createHmac('sha256', key); parts.forEach((p) => h.update(p)); return h.digest(); };
const sha256 = (...parts) => { const h = crypto.createHash('sha256'); parts.forEach((p) => h.update(p)); return h.digest(); };
// Pairing is commit-then-reveal: the initiator sends c = sha256(eph_i || n_i) BEFORE it sees the responder's key,
// and the responder checks the reveal against c before computing anything. Returns false on any mismatch.
const pairCommitOk = (c, ephI, nI) => Buffer.isBuffer(c) && crypto.timingSafeEqual(sha256(ephI, nI), c.length === 32 ? c : Buffer.alloc(32));
// Home hub token: the sync pairKey as base64url without padding. The hub stores sha256(token) as hex only.
const hubToken = (pairKey) => Buffer.from(pairKey).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
// `tailscale whois --json` -> {id, name, login} or null (null = the hub refuses with 403 peer_mismatch).
function parseWhois(j) {
  const n = j && j.Node; if (!n || typeof n.StableID !== 'string' || !n.StableID) return null;
  return { id: n.StableID, name: n.ComputedName || n.Name || 'device', login: (j.UserProfile && j.UserProfile.LoginName) || null };
}
// Source classes (HubAddress.classify): serve | https_required | lan | refuse
function classifySource(addr, { bound = [], lanMode = false, httpsRequiredForTailnet = false } = {}) {
  const a = String(addr).replace(/^::ffff:/, '');
  const ts = /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(a);
  const priv = /^(10\.|192\.168\.)/.test(a) || /^172\.(1[6-9]|2\d|3[01])\./.test(a);
  if (/^127\./.test(a) || a === '::1' || bound.includes(a)) return 'serve';
  if (ts) return httpsRequiredForTailnet && !lanMode ? 'https_required' : 'serve';
  if (lanMode && priv) return 'lan';
  return 'refuse';
}
const sas = (T) => String(sha256(Buffer.from('hariai-sas'), T).readUInt32BE(0) % 1000000).padStart(6, '0');
const sessionKeys = (secret, salt, info) => { const k = hkdf(secret, salt, info, 64); return { i2r: k.subarray(0, 32), r2i: k.subarray(32) }; };
const nonce = (ctr) => { const n = Buffer.alloc(12); n.writeBigUInt64BE(BigInt(ctr), 4); return n; };
function seal(key, ctr, obj) {
  const c = crypto.createCipheriv('chacha20-poly1305', key, nonce(ctr), { authTagLength: 16 });
  c.setAAD(Buffer.from(PROTO));
  return Buffer.concat([c.update(Buffer.from(JSON.stringify(obj))), c.final(), c.getAuthTag()]);
}
function open(key, ctr, frame) {
  if (frame.length < 17) throw new Error('sealed frame too short (< 17 bytes)');
  const d = crypto.createDecipheriv('chacha20-poly1305', key, nonce(ctr), { authTagLength: 16 });
  d.setAAD(Buffer.from(PROTO));
  d.setAuthTag(frame.subarray(frame.length - 16));
  return JSON.parse(Buffer.concat([d.update(frame.subarray(0, frame.length - 16)), d.final()]).toString('utf8'));
}
const MAX_FRAME = 4 * 1024 * 1024;
const frame = (payload) => {
  if (payload.length > MAX_FRAME) throw new Error('frame too large (> 4 MiB)'); const h = Buffer.alloc(4); h.writeUInt32BE(payload.length); return Buffer.concat([h, payload]); };

// ---- strings ----
// Length unit everywhere in the spec: Unicode scalar values (code points). Order everywhere: UTF-8 byte order
// (identical to code point order). NOT UTF-16 units (JS .length) and NOT grapheme clusters (Swift .count).
const cps = (s) => [...String(s)].length;
const cmp = (a, b) => Buffer.compare(Buffer.from(String(a), 'utf8'), Buffer.from(String(b), 'utf8'));
// Trim and collapse touch only U+0020 and U+0009 (not NBSP, not other Unicode spaces).
const trimSp = (s) => String(s).replace(/^[ \t]+|[ \t]+$/g, '');

// ---- memory.md ----
const MEM_LINE = /^- (.+) \(source: (claude|local|owner), date: (\d{4}-\d{2}-\d{2})\)\s*$/;
const RANK = { owner: 3, claude: 2, local: 1 };
// A keyword followed by : or =, OR any run of 13 or more digits where single spaces or hyphens between digits do not
// break the run ("4111 1111 1111 1111", "abc1234567890123456", 20 digits). No word boundary.
const SECRET_LIKE = /(password|passwd|api[_-]?key|secret|token)[ \t]*[:=]|\d(?:[ -]?\d){12,}/i;
function parseMemory(text) {
  const entries = []; const other = [];
  for (const line of String(text || '').split(/\r?\n/)) {
    const m = MEM_LINE.exec(line);
    if (m) entries.push({ fact: m[1], source: m[2], date: m[3] });
    else if (line.trim() !== '') other.push(line);
  }
  return { entries, other };
}
const fmt = (e) => `- ${e.fact} (source: ${e.source}, date: ${e.date})`;
function validateEntry(e) {
  if (!e || typeof e !== 'object') return 'body must be an object';
  if (typeof e.fact !== 'string' || !trimSp(e.fact)) return 'fact is required';
  if (cps(e.fact) > 500 || /[\r\n]/.test(e.fact)) return 'fact must be one line, max 500 chars';
  if (SECRET_LIKE.test(e.fact)) return 'fact looks like a secret; memory never stores those';
  if (typeof e.source !== 'string' || !Object.hasOwn(RANK, e.source)) return 'source must be claude, local or owner';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(e.date)) return 'date must be YYYY-MM-DD';
  return null;
}
const mkey = (e) => trimSp(e.fact).replace(/[ \t]+/g, ' ').toLowerCase();
function better(a, b) {
  if (a.date !== b.date) return a.date > b.date ? a : b;
  if (RANK[a.source] !== RANK[b.source]) return RANK[a.source] > RANK[b.source] ? a : b;
  return cmp(a.fact, b.fact) <= 0 ? a : b;
}
function mergeMemory(l, r) {
  const L = parseMemory(l); const R = parseMemory(r); const m = new Map();
  for (const e of [...L.entries, ...R.entries]) m.set(mkey(e), m.has(mkey(e)) ? better(m.get(mkey(e)), e) : e);
  const entries = [...m.values()].sort((a, b) => (a.date !== b.date ? (a.date < b.date ? 1 : -1) : cmp(a.fact, b.fact)));
  const other = [...new Set([...L.other, ...R.other])].sort(cmp);
  const lines = [...other, ...(other.length ? [''] : []), ...entries.map(fmt)];
  return lines.length ? lines.join('\n') + '\n' : '';
}

// ---- notes ----
function planWants(local, remote, base) {
  const want = [];
  for (const [p, R] of Object.entries(remote)) {
    const L = local[p];
    if (!L) want.push(p);
    else if (L.h === R.h) continue;
    else if (base[p] === L.h) want.push(p);
    else if (base[p] === R.h) continue;
    else want.push(p);
  }
  return want;
}
// Conflict copy name: "<path without extension> (conflict <deviceName> <YYYY-MM-DD HHmm> UTC)<ext>".
//  deviceName = name of the device the LOSING version came from (both devices know both names from pairing);
//  each code point outside [A-Za-z0-9_-] becomes one "_", then cut to 30 characters.
//  time = the LOSING version's mtime (manifest "m", ms since epoch) in UTC. Never "now", never local time.
const stamp = (ms) => new Date(ms).toISOString().replace('T', ' ').replace(/:/g, '').replace(/^(\d{4}-\d{2}-\d{2} \d{4}).*$/, '$1');
function conflictName(rel, loserDevice, loserMs) {
  const dot = rel.lastIndexOf('.');
  const dev = String(loserDevice).replace(/[^A-Za-z0-9_-]/gu, '_').slice(0, 30);
  return `${rel.slice(0, dot)} (conflict ${dev} ${stamp(loserMs)} UTC)${rel.slice(dot)}`;
}
const localWins = (L, R) => (L.m !== R.m ? L.m > R.m : L.h > R.h);
// Safe note path (normative; the tools.json pattern is only a first filter). Must hold on every OS, because a note
// created on a Mac has to be writable on Windows:
//  1-300 code points, NFC, "/" separators, no empty or dot-prefixed part, none of \ : * ? " < > | or control chars,
//  no part ending in a dot or space, no Windows device name (CON PRN AUX NUL COM0-9 LPT0-9, judged on the part of
//  each segment before its first dot), extension .md or .txt in any letter case.
const WIN_DEVICE = /^(con|prn|aux|nul|conin\$|conout\$|com[0-9\u00b9\u00b2\u00b3]|lpt[0-9\u00b9\u00b2\u00b3])$/i;
function safeRelPath(rel) {
  if (typeof rel !== 'string' || !rel || cps(rel) > 300 || rel.normalize('NFC') !== rel) return false;
  if (/[\u0000-\u001f\u007f\\:*?"<>|]/.test(rel) || rel.startsWith('/')) return false;
  const parts = rel.split('/');
  if (parts.some((p) => p === '' || p.startsWith('.') || /[ .]$/.test(p) || WIN_DEVICE.test(p.split('.')[0].replace(/ +$/, '')))) return false;
  return /\.(md|txt)$/i.test(rel);
}

// ---- settings ----
const FORBIDDEN = /token|secret|password|key|log|model|path|dir|auth/i;
// Canonical JSON of a value (keys sorted, no whitespace) used only to break ties.
const canon = (v) => (Array.isArray(v) ? '[' + v.map(canon).join(',') + ']'
  : v && typeof v === 'object' ? '{' + Object.keys(v).sort(cmp).map((k) => JSON.stringify(k) + ':' + canon(v[k])).join(',') + '}'
    : JSON.stringify(v));
function mergeSettings(local, remote, allowlist) {
  const patch = {};
  for (const [k, v] of Object.entries(remote || {})) {
    if (!allowlist.includes(k) || FORBIDDEN.test(k) || !v || !Number.isFinite(v.updatedAt)) continue;
    const l = local && local[k];
    // Last writer wins by updatedAt. Equal updatedAt with different values: the value whose canonical JSON is
    // larger in UTF-8 byte order wins, so both devices pick the same one and converge.
    const wins = !l || v.updatedAt > l.updatedAt || (v.updatedAt === l.updatedAt && cmp(canon(v.value), canon(l.value)) > 0);
    if (wins) patch[k] = { value: v.value, updatedAt: v.updatedAt };
  }
  return patch;
}

// ---- actions.log ----
const ACTION_RESULTS = ['ok', 'error', 'denied'];
const TOOL_NAMES = new Set(require('../tools.json').tools.map((t) => t.name));
// undo record: {kind, id, ...extra}; id is the 8-hex handle undo_action takes. One kind per undoable tool.
const UNDO_KINDS = {
  restore_from_trash: { action: 'move_to_trash', extra: [] },
  trash_note: { action: 'add_note', extra: ['path'] },
  remove_memory_line: { action: 'remember', extra: ['sha256'] },
  cancel_timer: { action: 'set_timer', extra: [] },
  cancel_reminder: { action: 'add_reminder', extra: [] },
};
const HEX8 = /^[0-9a-f]{8}$/;
function validateUndo(u, action) {
  if (!u || typeof u !== 'object' || Array.isArray(u)) return 'undo must be an object';
  if (typeof u.kind !== 'string' || !Object.hasOwn(UNDO_KINDS, u.kind)) return 'unknown undo kind';
  const k = UNDO_KINDS[u.kind];
  if (Object.keys(u).sort().join() !== ['id', 'kind', ...k.extra].sort().join()) return 'undo has wrong fields for its kind';
  if (typeof u.id !== 'string' || !HEX8.test(u.id)) return 'undo.id must be 8 hex characters';
  if (u.kind === 'trash_note' && !safeRelPath(u.path)) return 'undo.path must be a safe note path';
  if (u.kind === 'remove_memory_line' && !/^[0-9a-f]{64}$/.test(u.sha256)) return 'undo.sha256 must be 64 hex characters';
  if (k.action !== action) return 'undo kind does not match action';
  return null;
}
function validateActionLine(line) {
  let o; try { o = JSON.parse(line); } catch { return 'not json'; }
  if (!o || typeof o !== 'object' || Array.isArray(o)) return 'not an object';
  if (typeof o.time !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/.test(o.time)) return 'time must be ISO 8601 with offset';
  if (typeof o.action !== 'string' || !/^[a-z_]+$/.test(o.action) || !TOOL_NAMES.has(o.action)) return 'action must be a tool name';
  if (typeof o.target !== 'string') return 'target must be a string';
  if (o.action === 'undo_action' && !HEX8.test(o.target)) return 'undo_action target must be an 8-hex undo id';
  if (!['cloud', 'local'].includes(o.brain)) return 'brain must be cloud or local';
  if (typeof o.dry_run !== 'boolean') return 'dry_run must be boolean';
  if (!ACTION_RESULTS.includes(o.result)) return 'result must be ok, error or denied';
  const extra = Object.keys(o).filter((k) => !['time', 'action', 'target', 'brain', 'dry_run', 'result', 'undo', 'undo_info'].includes(k));
  if (extra.length) return 'unknown field: ' + extra[0];
  if ('undo' in o) {
    const e = validateUndo(o.undo, o.action); if (e) return e;
    if (o.result !== 'ok' || o.dry_run) return 'undo only on ok lines that changed something';
  }
  if ('undo_info' in o) {
    const u = o.undo_info;
    if (!u || typeof u !== 'object' || Array.isArray(u) || Object.keys(u).join() !== 'restored_to' || typeof u.restored_to !== 'string' || u.restored_to.length < 1 || u.restored_to.length > 500) return 'undo_info must be {restored_to: path}';
    if (o.action !== 'undo_action' || o.result !== 'ok') return 'undo_info only on ok undo_action lines';
  }
  return null;
}

// ---- persona ----
const HEAD = /^## (.+?)\s*$/;
const ATTR = /^> status: (approved|pending|rejected) \| source: ([a-z-]+) \| updated: (\d{4}-\d{2}-\d{2})\s*$/;
function parsePersona(text) {
  const sections = []; let cur = null; let title = null;
  const builder = /^<!-- hariai-persona v\d+/m.test(String(text));
  for (const line of String(text).split(/\r?\n/)) {
    if (/^# /.test(line) && !title) { title = line.slice(2).trim(); continue; }
    const h = HEAD.exec(line);
    if (h) { cur = { name: h[1], status: null, source: null, updated: null, body: [] }; sections.push(cur); continue; }
    if (!cur) continue;
    const a = ATTR.exec(line);
    if (a && cur.status === null) { [, cur.status, cur.source, cur.updated] = a; continue; }
    cur.body.push(line);
  }
  return {
    title,
    sections: sections.map((s) => ({ name: s.name, status: s.status || (builder ? 'approved' : 'pending'), source: s.source, updated: s.updated, body: s.body.join('\n').trim() })),
  };
}
// Sections that reach a prompt: approved only; "People" is dropped for a cloud brain unless the owner allowed it.
function promptSections(p, { brain = 'local', sharePeople = false } = {}) {
  return p.sections.filter((s) => s.status === 'approved' && !(brain === 'cloud' && !sharePeople && s.name === 'People')).map((s) => s.name);
}
// Persona sync rule (one rule, every spec file): the profile never syncs unless the owner opted in
// (personality.meta.json "sync": true, default false) on the sending device.
const personaMayLeave = (meta) => !!(meta && meta.sync === true);

// ---- mini JSON Schema validator (the subset the spec uses) ----
function validate(schema, v, path = '$') {
  const err = (m) => `${path}: ${m}`;
  if (schema.enum && !schema.enum.includes(v)) return err('not in enum');
  const t = schema.type;
  if (t) {
    const ok = t === 'array' ? Array.isArray(v) : t === 'object' ? v && typeof v === 'object' && !Array.isArray(v)
      : t === 'integer' ? Number.isInteger(v) : t === 'null' ? v === null : typeof v === t;
    if (!ok) return err(`expected ${t}`);
  }
  if (typeof v === 'string') {
    if (schema.minLength !== undefined && cps(v) < schema.minLength) return err('too short');
    if (schema.maxLength !== undefined && cps(v) > schema.maxLength) return err('too long');
    if (schema.pattern && !new RegExp(schema.pattern, 'u').test(v)) return err('pattern');
  }
  if (typeof v === 'number') {
    if (schema.minimum !== undefined && v < schema.minimum) return err('below minimum');
    if (schema.maximum !== undefined && v > schema.maximum) return err('above maximum');
  }
  if (Array.isArray(v)) {
    if (schema.minItems !== undefined && v.length < schema.minItems) return err('too few items');
    if (schema.maxItems !== undefined && v.length > schema.maxItems) return err('too many items');
    if (schema.items) for (let i = 0; i < v.length; i++) { const e = validate(schema.items, v[i], `${path}[${i}]`); if (e) return e; }
  }
  if (v && typeof v === 'object' && !Array.isArray(v)) {
    for (const r of schema.required || []) if (!(r in v)) return err(`missing ${r}`);
    const props = schema.properties || {};
    for (const [k, val] of Object.entries(v)) {
      if (props[k]) { const e = validate(props[k], val, `${path}.${k}`); if (e) return e; }
      else if (schema.additionalProperties === false) return err(`unexpected ${k}`);
    }
  }
  return null;
}

module.exports = { hubToken, parseWhois, classifySource, pairCommitOk, cps, cmp, canon, personaMayLeave, UNDO_KINDS, PROTO, privFromRaw, pubRaw, dh, hkdf, hmac, sha256, sas, sessionKeys, seal, open, frame,
  parseMemory, fmt, validateEntry, mergeMemory, planWants, conflictName, localWins, safeRelPath, mergeSettings,
  validateActionLine, parsePersona, promptSections, validate };
