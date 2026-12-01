// Built by Hari - MIT License
'use strict';
// The brain router. A "provider" is any object { id, available(): Promise<boolean>, ask(req): Promise<{text}> }.
// The router tries providers in the order you configure and falls back to the next one when a provider
// is unavailable or fails. Nothing here talks to the network: providers do, and only if you add them.
//   const router = createRouter({ providers: [claude, local, hub], order: ['claude-cli', 'local', 'hub'] });
//   const { text, provider, tried } = await router.ask({ system, prompt });

class AllProvidersFailedError extends Error {
  constructor(tried) {
    super('no brain could answer: ' + (tried.map((t) => `${t.id}: ${t.error || 'skipped'}`).join('; ') || 'no providers configured'));
    this.name = 'AllProvidersFailedError';
    this.tried = tried;
  }
}

function createRouter({ providers = [], order, onAttempt } = {}) {
  const byId = new Map();
  for (const p of providers) {
    if (!p || typeof p.id !== 'string' || typeof p.ask !== 'function') throw new Error('a provider needs an id and an ask() function');
    if (byId.has(p.id)) throw new Error('duplicate provider id: ' + p.id);
    byId.set(p.id, p);
  }
  let current = order ? order.filter((id) => byId.has(id)) : [...byId.keys()];

  return {
    ids: () => [...byId.keys()],
    getOrder: () => [...current],
    // Unknown ids are ignored, duplicates dropped. An empty order means "no brain" (slash commands and tools still work).
    setOrder(ids) { current = [...new Set((ids || []).filter((id) => byId.has(id)))]; return [...current]; },
    async ask(req) {
      const tried = [];
      for (const id of current) {
        const p = byId.get(id);
        let note;
        try {
          if (typeof p.available === 'function' && !(await p.available())) {
            note = { id, ok: false, error: 'not available' };
          } else {
            const out = await p.ask(req);
            if (!out || typeof out.text !== 'string' || !out.text.trim()) {
              note = { id, ok: false, error: 'empty answer' };
            } else {
              note = { id, ok: true };
              tried.push(note);
              if (onAttempt) onAttempt(note);
              return { text: out.text, provider: id, tried };
            }
          }
        } catch (e) { note = { id, ok: false, error: (e && e.message) || String(e) }; }
        tried.push(note);
        if (onAttempt) onAttempt(note);
      }
      throw new AllProvidersFailedError(tried);
    },
  };
}

module.exports = { createRouter, AllProvidersFailedError };
