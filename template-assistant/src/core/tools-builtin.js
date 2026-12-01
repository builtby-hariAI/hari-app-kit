// Built by Hari - MIT License
'use strict';
// Three safe example tools. Copy one as the pattern for your own.
const crypto = require('node:crypto');
const { writeJson, readJson } = require('@builtbyhari/persist');

// 1. time: read-only, needs no confirmation.
const timeTool = ({ now = () => new Date() } = {}) => ({
  name: 'time',
  description: 'Tell the current local date and time',
  run: () => now().toString(),
});

// 2. notes: changes your notes file, so it is "mutating" and must be undoable.
//    args: { action: 'add', text } or { action: 'list' }
function notesTool({ file }) {
  async function read() {
    try { return (await readJson(file)).data.notes || []; } catch (e) { if (e && e.code === 'E_NOT_FOUND') return []; throw e; }
  }
  return {
    name: 'notes',
    description: 'Add a note or list your notes. args: {action:"add"|"list", text}',
    mutating: true,
    async run(args) {
      if (args.action === 'list') return read();
      if (args.action !== 'add') throw new Error('action must be add or list');
      const text = String(args.text || '').trim().slice(0, 1000);
      if (!text) throw new Error('text is required');
      const notes = await read();
      const note = { id: crypto.randomBytes(4).toString('hex'), text, at: new Date().toISOString() };
      notes.push(note);
      await writeJson(file, { notes });
      return note;
    },
    // Undo an add by removing exactly that note. (A list changes nothing, so there is nothing to undo.)
    async undo(args, result) {
      if (args.action !== 'add' || !result) return;
      await writeJson(file, { notes: (await read()).filter((n) => n.id !== result.id) });
    },
  };
}

// 3. open_url: asks first, https only. `open` is given by the app (Electron's shell.openExternal).
function openUrlTool({ open }) {
  return {
    name: 'open_url',
    description: 'Open a web page (https only) in your browser. Always asks first. args: {url}',
    confirm: true,
    describeCall: (a) => 'Open ' + String(a.url || ''),
    async run(args) {
      let u;
      try { u = new URL(String(args.url || '')); } catch { throw new Error('not a valid URL'); }
      if (u.protocol !== 'https:') throw new Error('only https links can be opened');
      await open(u.toString());
      return 'opened ' + u.host;
    },
  };
}

module.exports = { timeTool, notesTool, openUrlTool };
