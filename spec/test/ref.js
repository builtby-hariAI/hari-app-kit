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
const dh = (priv, rawPub) => crypto.diffieHellman({
  privateKey: priv,
  publicKey: crypto.createPublicKey({ key: Buffer.concat([SPKI_PREFIX, rawPub]), format: 'der', type: 'spki' }),
});
const hkdf = (ikm, salt, info, len = 32) => Buffer.from(crypto.hkdfSync('sha256', ikm, salt, info, len));
const hmac = (key, ...parts) => { const h = crypto.createHmac('sha256', key); parts.forEach((p) => h.update(p)); return h.digest(); };
const sha256 = (...parts) => { const h = crypto.createHash('sha256'); parts.forEach((p) => h.update(p)); return h.digest(); };
const sas = (T) => String(sha256(Buffer.from('hariai-sas'), T).readUInt32BE(0) % 1000000).padStart(6, '0');
const sessionKeys = (secret, salt, info) => { const k = hkdf(secret, salt, info, 64); return { i2r: k.subarray(0, 32), r2i: k.subarray(32) }; };
const nonce = (ctr) => { const n = Buffer.alloc(12); n.writeBigUInt64BE(BigInt(ctr), 4); return n; };
function seal(key, ctr, obj) {
  const c = crypto.createCipheriv('chacha20-poly1305', key, nonce(ctr), { authTagLength: 16 });
  c.setAAD(Buffer.from(PROTO));
  return Buffer.concat([c.update(Buffer.from(JSON.stringify(obj))), c.final(), c.getAuthTag()]);
}
function open(key, ctr, frame) {
  const d = crypto.createDecipheriv('chacha20-poly1305', key, nonce(ctr), { authTagLength: 16 });
  d.setAAD(Buffer.from(PROTO));
  d.setAuthTag(frame.subarray(frame.length - 16));
  return JSON.parse(Buffer.concat([d.update(frame.subarray(0, frame.length - 16)), d.final()]).toString('utf8'));
}
const frame = (payload) => { const h = Buffer.alloc(4); h.writeUInt32BE(payload.length); return Buffer.concat([h, payload]); };

// ---- memory.md ----
const MEM_LINE = /^- (.+) \(source: (claude|local|owner), date: (\d{4}-\d{2}-\d{2})\)\s*$/;
const RANK = { owner: 3, claude: 2, local: 1 };
const SECRET_LIKE = /(password|passwd|api[_-]?key|secret|token)\s*[:=]|\b\d{13,19}\b/i;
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
  if (typeof e.fact !== 'string' || !e.fact.trim()) return 'fact is required';
  if (e.fact.length > 500 || /[\r\n]/.test(e.fact)) return 'fact must be one line, max 500 chars';
  if (SECRET_LIKE.test(e.fact)) return 'fact looks like a secret; memory never stores those';
  if (!RANK[e.source]) return 'source must be claude, local or owner';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(e.date)) return 'date must be YYYY-MM-DD';
  return null;
}
const mkey = (e) => e.fact.trim().replace(/\s+/g, ' ').toLowerCase();
function better(a, b) {
  if (a.date !== b.date) return a.date > b.date ? a : b;
  if (RANK[a.source] !== RANK[b.source]) return RANK[a.source] > RANK[b.source] ? a : b;
  return a.fact <= b.fact ? a : b;
}
function mergeMemory(l, r) {
  const L = parseMemory(l); const R = parseMemory(r); const m = new Map();
  for (const e of [...L.entries, ...R.entries]) m.set(mkey(e), m.has(mkey(e)) ? better(m.get(mkey(e)), e) : e);
  const entries = [...m.values()].sort((a, b) => (a.date !== b.date ? (a.date < b.date ? 1 : -1) : (a.fact < b.fact ? -1 : a.fact > b.fact ? 1 : 0)));
  const other = [...new Set([...L.other, ...R.other])].sort();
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
const stamp = (ms) => new Date(ms).toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
function conflictName(rel, device, ms) {
  const dot = rel.lastIndexOf('.');
  return `${rel.slice(0, dot)} (conflict ${String(device).replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 30)} ${stamp(ms)})${rel.slice(dot)}`;
}
const localWins = (L, R) => (L.m !== R.m ? L.m > R.m : L.h > R.h);
function safeRelPath(rel) {
  if (typeof rel !== 'string' || !rel || rel.length > 300 || rel.includes('\0')) return false;
  if (rel.includes('\\') || rel.startsWith('/') || /^[a-zA-Z]:/.test(rel)) return false;
  if (rel.split('/').some((p) => p === '' || p === '.' || p === '..' || p.startsWith('.'))) return false;
  return /\.(md|txt)$/i.test(rel);
}

// ---- settings ----
const FORBIDDEN = /token|secret|password|key|log|model|path|dir|auth/i;
function mergeSettings(local, remote, allowlist) {
  const patch = {};
  for (const [k, v] of Object.entries(remote || {})) {
    if (!allowlist.includes(k) || FORBIDDEN.test(k) || !v || !Number.isFinite(v.updatedAt)) continue;
    const l = local && local[k];
    if (!l || v.updatedAt > l.updatedAt) patch[k] = { value: v.value, updatedAt: v.updatedAt };
  }
  return patch;
}

// ---- actions.log ----
const ACTION_RESULTS = ['ok', 'error', 'denied'];
function validateActionLine(line) {
  let o; try { o = JSON.parse(line); } catch { return 'not json'; }
  if (!o || typeof o !== 'object' || Array.isArray(o)) return 'not an object';
  if (typeof o.time !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/.test(o.time)) return 'time must be ISO 8601 with offset';
  if (typeof o.action !== 'string' || !/^[a-z_]+$/.test(o.action)) return 'action must be a tool name';
  if (typeof o.target !== 'string') return 'target must be a string';
  if (!['cloud', 'local'].includes(o.brain)) return 'brain must be cloud or local';
  if (typeof o.dry_run !== 'boolean') return 'dry_run must be boolean';
  if (!ACTION_RESULTS.includes(o.result)) return 'result must be ok, error or denied';
  const extra = Object.keys(o).filter((k) => !['time', 'action', 'target', 'brain', 'dry_run', 'result', 'undo', 'undo_info'].includes(k));
  if (extra.length) return 'unknown field: ' + extra[0];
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
const promptSections = (p) => p.sections.filter((s) => s.status === 'approved').map((s) => s.name);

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
    if (schema.minLength !== undefined && v.length < schema.minLength) return err('too short');
    if (schema.maxLength !== undefined && v.length > schema.maxLength) return err('too long');
    if (schema.pattern && !new RegExp(schema.pattern).test(v)) return err('pattern');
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

module.exports = { PROTO, privFromRaw, pubRaw, dh, hkdf, hmac, sha256, sas, sessionKeys, seal, open, frame,
  parseMemory, fmt, validateEntry, mergeMemory, planWants, conflictName, localWins, safeRelPath, mergeSettings,
  validateActionLine, parsePersona, promptSections, validate };
