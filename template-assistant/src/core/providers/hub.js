// Built by Hari - MIT License
'use strict';
// STUB: an optional "hub" brain, meaning another of YOUR machines that answers for this one.
// It does nothing until you give it a send function (for example an HTTPS call over your own private network):
//   createHubProvider({ send: async ({ system, prompt }) => 'answer from your hub' })
function createHubProvider({ send } = {}) {
  return {
    id: 'hub',
    async available() { return typeof send === 'function'; },
    async ask(req) {
      if (typeof send !== 'function') throw new Error('no hub connected');
      return { text: String(await send(req)) };
    },
  };
}
module.exports = { createHubProvider };
