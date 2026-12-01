// Built by Hari - MIT License
'use strict';
// The assistant core: handle(text). It glues the pieces together and holds no secrets.
//  - Slash commands work with NO brain at all:  /remember <text>   /tool <name> [json]   /undo   /tools
//  - Anything else goes to the brain router with your personality + saved memories as context.
//  - A reply line "REMEMBER: ..." becomes a PROPOSAL (you are asked; nothing is saved).
//  - A reply line "TOOL: name {json}" runs through the registry, so confirmation and undo still apply.
function createAssistant({ router, memory, tools, getPersonality }) {
  async function system() {
    const mem = await memory.asPrompt();
    return [
      getPersonality(),
      mem ? '## Things the user chose to let you remember\n' + mem : '',
      '## How to act\nTo suggest remembering something, add a line "REMEMBER: <text>". To use a tool, add one line "TOOL: <name> <json args>". Tools: ' + tools.list().map((t) => t.name).join(', ') + '.',
    ].filter(Boolean).join('\n\n');
  }

  async function runTool(name, args, confirm) {
    const r = await tools.invoke(name, args, { confirm });
    if (r.declined) return 'Okay, I did not do that.';
    if (!r.ok) return 'That did not work: ' + r.error;
    return typeof r.result === 'string' ? r.result : JSON.stringify(r.result);
  }

  async function slash(text, confirm) {
    const [cmd, ...rest] = text.slice(1).split(/\s+/);
    const arg = rest.join(' ');
    if (cmd === 'remember') { const p = memory.propose(arg); return { text: p ? 'Remember this? ' + p.text : 'Nothing to remember.', proposals: p ? [p] : [] }; }
    if (cmd === 'undo') { const r = await tools.undo(); return { text: r.ok ? 'Undid ' + r.undone + '.' : r.error, proposals: [] }; }
    if (cmd === 'tools') return { text: tools.list().map((t) => t.name + (t.confirm ? ' (asks first)' : '') + ': ' + t.description).join('\n'), proposals: [] };
    if (cmd === 'tool') {
      const m = arg.match(/^([a-z0-9_]+)\s*(.*)$/);
      if (!m) return { text: 'Use: /tool <name> {json}', proposals: [] };
      let args = {};
      if (m[2]) { try { args = JSON.parse(m[2]); } catch { return { text: 'The arguments must be JSON.', proposals: [] }; } }
      return { text: await runTool(m[1], args, confirm), proposals: [] };
    }
    return { text: 'Unknown command. Try /tools', proposals: [] };
  }

  return {
    // -> { text, provider?, proposals:[{id,text}] }
    async handle(input, { confirm } = {}) {
      const text = String(input || '').trim();
      if (!text) return { text: '', proposals: [] };
      if (text.startsWith('/')) return slash(text, confirm);
      const out = await router.ask({ system: await system(), prompt: text });
      const proposals = []; const shown = [];
      let toolNote = '';
      for (const line of out.text.split(/\r?\n/)) {
        const rem = line.match(/^REMEMBER:\s*(.+)$/);
        const tl = line.match(/^TOOL:\s*([a-z0-9_]+)\s*(.*)$/);
        if (rem) { const p = memory.propose(rem[1]); if (p) proposals.push(p); }
        else if (tl && !toolNote) {
          let args = {};
          try { if (tl[2]) args = JSON.parse(tl[2]); } catch { toolNote = 'I could not read the tool arguments.'; continue; }
          toolNote = await runTool(tl[1], args, confirm);
        } else shown.push(line);
      }
      return { text: [shown.join('\n').trim(), toolNote].filter(Boolean).join('\n\n'), provider: out.provider, proposals };
    },
  };
}
module.exports = { createAssistant };
