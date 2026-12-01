// Built by Hari - MIT License
'use strict';
// Tools registry. A tool is { name, description, mutating, confirm, run(args), undo(args, result) }.
//  - confirm: true  -> the user must say yes (via the `confirm` callback passed to invoke) before it runs.
//  - mutating: true -> it changes something, so it MUST supply undo(); the registry remembers the last 20 for undo().
function createTools({ maxUndo = 20 } = {}) {
  const tools = new Map();
  const history = [];

  return {
    register(tool) {
      if (!tool || !/^[a-z][a-z0-9_]{0,31}$/.test(tool.name || '')) throw new Error('tool name must be lower_snake_case');
      if (typeof tool.run !== 'function') throw new Error(tool.name + ': run() is required');
      if (tool.mutating && typeof tool.undo !== 'function') throw new Error(tool.name + ': a mutating tool must provide undo()');
      if (tools.has(tool.name)) throw new Error('duplicate tool: ' + tool.name);
      tools.set(tool.name, tool);
    },
    list: () => [...tools.values()].map((t) => ({ name: t.name, description: t.description || '', mutating: !!t.mutating, confirm: !!t.confirm })),
    // -> { ok:true, result } | { ok:false, declined:true } | { ok:false, error }
    async invoke(name, args = {}, { confirm } = {}) {
      const t = tools.get(name);
      if (!t) return { ok: false, error: 'unknown tool: ' + name };
      if (t.confirm) {
        const description = t.describeCall ? t.describeCall(args) : `${name} ${JSON.stringify(args)}`;
        const yes = typeof confirm === 'function' ? await confirm({ tool: name, args, description }) : false;
        if (yes !== true) return { ok: false, declined: true };
      }
      try {
        const result = await t.run(args);
        if (t.mutating) { history.push({ tool: name, args, result }); if (history.length > maxUndo) history.shift(); }
        return { ok: true, result };
      } catch (e) { return { ok: false, error: (e && e.message) || String(e) }; }
    },
    canUndo: () => history.length > 0,
    // Reverses the most recent mutating call. -> { ok, undone? , error? }
    async undo() {
      const last = history.pop();
      if (!last) return { ok: false, error: 'nothing to undo' };
      try { await tools.get(last.tool).undo(last.args, last.result); return { ok: true, undone: last.tool }; }
      catch (e) { history.push(last); return { ok: false, error: (e && e.message) || String(e) }; }
    },
  };
}

module.exports = { createTools };
