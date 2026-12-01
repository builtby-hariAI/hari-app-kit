// Built by Hari - MIT License
'use strict';
// STUB: an optional local-model brain. It does nothing until you plug in a function:
//   createLocalModelProvider({ generate: async ({ system, prompt }) => 'text from your own local model' })
// Nothing is bundled and no model is downloaded. Use any runtime whose licence you have checked (docs/BUILD-YOUR-OWN.md).
function createLocalModelProvider({ generate } = {}) {
  return {
    id: 'local',
    async available() { return typeof generate === 'function'; },
    async ask(req) {
      if (typeof generate !== 'function') throw new Error('no local model plugged in');
      return { text: String(await generate(req)) };
    },
  };
}
module.exports = { createLocalModelProvider };
