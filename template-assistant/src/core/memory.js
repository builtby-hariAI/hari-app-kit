// Built by Hari - MIT License
'use strict';
// Memory with "ask before saving". Anything the assistant wants to remember is only a PROPOSAL until the
// user confirms it. Saved memories live in one JSON file, written crash-safe by @builtbyhari/persist.
const crypto = require('node:crypto');
const { writeJson, readJson } = require('@builtbyhari/persist');

const MAX_TEXT = 500;
const MAX_PENDING = 20;

function createMemory({ file }) {
  if (!file) throw new Error('file is required');
  const pending = new Map(); // id -> { id, text }  (RAM only: nothing is saved yet)
  let items = null;

  async function load() {
    if (items) return items;
    try {
      const r = await readJson(file, { validate: (b) => { const v = JSON.parse(b.toString('utf8')); if (!Array.isArray(v.items)) throw new Error('bad memory file'); return v; } });
      items = r.data.items;
    } catch (e) { if (e && e.code === 'E_NOT_FOUND') items = []; else throw e; }
    return items;
  }
  const save = () => writeJson(file, { version: 1, items });

  return {
    // Step 1: suggest. Saves NOTHING. Returns the proposal so the UI can ask "Remember this?".
    propose(text) {
      const t = String(text || '').trim().slice(0, MAX_TEXT);
      if (!t) return null;
      if (pending.size >= MAX_PENDING) pending.delete(pending.keys().next().value);
      const id = crypto.randomBytes(4).toString('hex');
      pending.set(id, { id, text: t });
      return { id, text: t };
    },
    listPending: () => [...pending.values()].map((p) => ({ ...p })),
    // Step 2a: the user said yes. This is the ONLY path that writes to disk.
    async confirm(id) {
      const p = pending.get(id);
      if (!p) return null;
      await load();
      const item = { id: p.id, text: p.text, savedAt: new Date().toISOString() };
      items.push(item);
      await save();
      pending.delete(id);
      return { ...item };
    },
    // Step 2b: the user said no. Dropped, never written.
    reject: (id) => pending.delete(id),
    async list() { return (await load()).map((i) => ({ ...i })); },
    async forget(id) {
      await load();
      const n = items.findIndex((i) => i.id === id);
      if (n < 0) return false;
      items.splice(n, 1);
      await save();
      return true;
    },
    async asPrompt(limit = 40) { return (await load()).slice(-limit).map((i) => '- ' + i.text).join('\n'); },
  };
}

module.exports = { createMemory };
