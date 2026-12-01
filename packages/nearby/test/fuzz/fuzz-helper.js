// Built by Hari - MIT License
'use strict';
// Tiny dependency-free fuzz helper: seeded PRNG, mutation of valid fixtures, time budget, per-case time limit.
//   FUZZ_BUDGET_MS  time budget per fuzz loop (default 1000 ms for `npm test`; run-fuzz.js sets more for --ci / --long)
//   FUZZ_SEED       base seed (default fixed per loop name, so a failure reproduces; the failing seed is in the message)
//   FUZZ_CASE_MS    max time for one case (default 50 ms; network loops pass a larger maxCaseMs)
const NASTY_STRINGS = ['', ' ', '\0', '\n', '\r\n', '..', '../', '..\\', '/', '\\', 'CON', 'con.tar.gz', 'NUL.txt', 'a'.repeat(300), 'a'.repeat(70000),
  '__proto__', 'constructor', 'toString', '\u202e', '\ud800', '\u{1F600}'.repeat(40), '%00', '%2e%2e%2f', 'C:\\x', '\\\\?\\C:\\x', 'a.txt:stream',
  '<script>', '"\'', '${x}', '-1', 'NaN', 'null'];
const NASTY_NUMBERS = [0, -1, 1, 0.5, NaN, Infinity, -Infinity, 2 ** 31, 2 ** 32, 2 ** 53, 2 ** 53 + 2, -(2 ** 53), 65535, 65536, 1e308];

function prng(seed) { // mulberry32
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const hashStr = (s) => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; };

class Rng {
  constructor(seed) { this.seed = seed >>> 0; this.next = prng(seed); }
  int(n) { return Math.floor(this.next() * n); }
  range(a, b) { return a + this.int(b - a + 1); }
  bool(p = 0.5) { return this.next() < p; }
  pick(arr) { return arr[this.int(arr.length)]; }
  bytes(n) { const b = Buffer.alloc(n); for (let i = 0; i < n; i++) b[i] = this.int(256); return b; }
  hex(n) { let s = ''; for (let i = 0; i < n; i++) s += '0123456789abcdef'[this.int(16)]; return s; }
  nasty() { return this.pick(NASTY_STRINGS); }
  nastyNumber() { return this.pick(NASTY_NUMBERS); }
}

// Mutate a string: replace, delete, insert, duplicate a slice, truncate, splice in a nasty string.
function mutateText(rng, s) {
  let t = String(s);
  const n = rng.range(1, 3);
  for (let k = 0; k < n; k++) {
    const i = rng.int(t.length + 1); const j = Math.min(t.length, i + rng.range(1, 8));
    switch (rng.int(6)) {
      case 0: t = t.slice(0, i) + String.fromCharCode(rng.int(0x250)) + t.slice(i + 1); break;
      case 1: t = t.slice(0, i) + t.slice(j); break;
      case 2: t = t.slice(0, i) + rng.nasty() + t.slice(i); break;
      case 3: t = t.slice(0, j) + t.slice(i, j) + t.slice(j); break;
      case 4: t = t.slice(0, i); break;
      default: t = t.slice(0, i) + String.fromCharCode(rng.int(32)) + t.slice(i); break;
    }
  }
  return t;
}
function mutateBuffer(rng, b) {
  const out = Buffer.from(b);
  const n = rng.range(1, 4);
  for (let k = 0; k < n && out.length; k++) {
    const i = rng.int(out.length);
    if (rng.bool(0.5)) out[i] ^= 1 << rng.int(8); else out[i] = rng.int(256);
  }
  if (rng.bool(0.2)) return out.subarray(0, rng.int(out.length + 1));
  if (rng.bool(0.1)) return Buffer.concat([out, rng.bytes(rng.range(1, 32))]);
  return out;
}

// Mutate a JSON-like value (deep clone first): type swaps, missing/extra keys, edge numbers, __proto__ keys, deep nesting.
function mutateJson(rng, value) {
  const v = JSON.parse(JSON.stringify(value));
  const leaf = (x) => {
    switch (rng.int(12)) {
      case 0: return null;
      case 1: return rng.nasty();
      case 2: return rng.nastyNumber();
      case 3: return typeof x === 'string' ? mutateText(rng, x) : String(x);
      case 4: return [x];
      case 5: return { a: x };
      case 6: return typeof x === 'number' ? x + rng.pick([-1, 1, 0.5]) : !x;
      case 7: return undefined; // dropped by JSON.stringify
      case 8: { let o = x; for (let i = 0, n = rng.range(2, 40); i < n; i++) o = [o]; return o; }
      case 9: return JSON.parse('{"__proto__":{"polluted":true},"constructor":{"prototype":{"polluted":true}}}');
      case 10: return typeof x === 'string' ? x.repeat(Math.min(rng.range(2, 400), Math.ceil(100000 / Math.max(1, x.length)))) : x;
      default: return x;
    }
  };
  const walk = (node, d) => {
    if (node && typeof node === 'object' && d < 6 && rng.bool(0.6)) {
      const keys = Object.keys(node);
      if (keys.length) { const k = rng.pick(keys); node[k] = walk(node[k], d + 1); if (rng.bool(0.1)) delete node[rng.pick(keys)]; return node; }
    }
    return leaf(node);
  };
  const r = walk(v, 0);
  if (r && typeof r === 'object' && !Array.isArray(r) && rng.bool(0.3)) r[rng.nasty()] = rng.nasty();
  return r === undefined ? {} : r;
}

const brief = (x) => {
  let s;
  try { s = Buffer.isBuffer(x) ? 'Buffer<' + x.toString('hex').slice(0, 160) + '>' : JSON.stringify(x); } catch { s = String(x); }
  return (s === undefined ? 'undefined' : s).slice(0, 300);
};

// An "internal crash" is a throw that is not a deliberate, typed error (the code blew up instead of refusing).
function isInternalCrash(e) { return !(e instanceof Error) || e instanceof TypeError || e instanceof RangeError || e instanceof ReferenceError || e instanceof EvalError; }
// Run fn; returns {ok, value} or {ok:false, err}. Throws when the failure is an internal crash.
function typedOutcome(fn, describe = () => '') {
  try { return { ok: true, value: fn() }; } catch (e) {
    if (isInternalCrash(e)) throw new Error(`untyped error ${e && e.constructor && e.constructor.name}: ${e && e.message} ${describe()}`);
    return { ok: false, err: e };
  }
}
async function typedOutcomeAsync(fn, describe = () => '') {
  try { return { ok: true, value: await fn() }; } catch (e) {
    if (isInternalCrash(e)) throw new Error(`untyped error ${e && e.constructor && e.constructor.name}: ${e && e.message} ${describe()}`);
    return { ok: false, err: e };
  }
}

const budgetMs = (def = 1000) => Number(process.env.FUZZ_BUDGET_MS) || def;

/**
 * Run `body(rng, i)` with fresh seeds until the budget is spent (and at least minCases times).
 * body may return a string describing the input; it is added to a slow-case message.
 * Option cpu:true measures CPU time instead of wall-clock (for loops that do real file I/O, where OS scheduling under load inflates wall time).
 * A case fails when it throws, or takes longer than maxCaseMs (a hang or a pathological slow path).
 * Failure messages carry the seed; replay with  FUZZ_SEED=<seed> FUZZ_BUDGET_MS=1  (minCases cases starting there).
 */
async function fuzz(name, body, { budget = budgetMs(), maxCaseMs = Number(process.env.FUZZ_CASE_MS) || 50, minCases = 50, baseSeed, cpu = false } = {}) {
  const seed0 = baseSeed ?? (process.env.FUZZ_SEED != null ? Number(process.env.FUZZ_SEED) : hashStr(name));
  const start = Date.now(); const heap0 = process.memoryUsage().heapUsed;
  let i = 0; let slowest = 0;
  for (; i < minCases || Date.now() - start < budget; i++) {
    const seed = (seed0 + i) >>> 0;
    let desc = '';
    const once = async () => {
      const t0 = process.hrtime.bigint(); const c0 = process.cpuUsage();
      try { desc = await body(new Rng(seed), i); } catch (e) { if (e && typeof e === 'object') e.message = `[${name}] case ${i} seed ${seed}: ${e.message}`; throw e; }
      if (cpu) { const c = process.cpuUsage(c0); return (c.user + c.system) / 1000; } // CPU time: a descheduled process (CI load) is not a hang, a spinning one is
      return Number(process.hrtime.bigint() - t0) / 1e6;
    };
    let ms = await once();
    if (ms > maxCaseMs) ms = Math.min(ms, await once()); // a GC pause or antivirus scan is not a hang: it must be slow twice
    if (ms > slowest) slowest = ms;
    if (ms > maxCaseMs) throw new Error(`[${name}] case ${i} seed ${seed}: took ${ms.toFixed(1)} ms twice (limit ${maxCaseMs} ms): possible hang or pathological input ${typeof desc === 'string' ? desc : ''}`);
  }
  const growthMb = (process.memoryUsage().heapUsed - heap0) / 1048576;
  if (growthMb > 200) throw new Error(`[${name}] heap grew ${growthMb.toFixed(0)} MB over ${i} cases: unbounded memory`);
  return { cases: i, slowestMs: slowest, growthMb };
}

// Known-bug reproducers: skipped normally; FUZZ_REPRO=1 runs them (each must FAIL until the product bug is fixed).
const bugTest = (test) => (process.env.FUZZ_REPRO ? test : test.skip);

module.exports = { bugTest, Rng, fuzz, mutateJson, mutateText, mutateBuffer, typedOutcome, typedOutcomeAsync, isInternalCrash, brief, budgetMs, hashStr, NASTY_STRINGS };
