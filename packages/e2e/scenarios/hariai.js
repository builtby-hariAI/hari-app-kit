// Built by Hari - MIT License
// HariAI click-through: opens, first-run appears, skip to chat, send a message to a MOCK Ollama, see a streamed reply, RAM after 60 s.
'use strict';
const mock = require('../mock-ollama');
module.exports = {
  name: 'hariai',
  appDir: process.env.HARIAI_DIR || 'G:/Developer/Projects/_wt/hariai-shell/win',
  setup: async (ctx) => { ctx.mock = await mock.start(); },
  teardown: async (ctx) => { await ctx.mock.close(); },
  // HARIAI_USER_DATA = temp profile; HARIAI_OLLAMA_HOST = the mock (the brain accepts local hosts only)
  env: (ctx) => ({ HARIAI_USER_DATA: ctx.userData, HARIAI_OLLAMA_HOST: ctx.mock.host }),
  steps: [
    { expect: { text: 'What should we call you?' }, label: 'app opens on first-run' },
    { screenshot: 'first-run' },
    { click: { role: 'button', name: 'Chat' }, label: 'skip to chat' },
    { expect: { role: 'textbox', name: /Type a message/ }, label: 'chat composer visible' },
    { label: 'pick the mock model', fn: async (ctx, page) => { await page.locator('#ch-model').selectOption(ctx.mock.model); } },
    { screenshot: 'chat' },
    { type: { css: '#ch-input', text: 'Say hello' }, label: 'type a message' },
    { click: { role: 'button', name: 'Send' }, label: 'send' },
    { expect: { text: 'Hello from the mock model' }, timeout: 20000, label: 'streamed reply appears' },
    { label: 'mock server received /api/chat', fn: async (ctx) => { if (!ctx.mock.hits.includes('POST /api/chat')) throw new Error('hits: ' + ctx.mock.hits.join(', ')); } },
    { screenshot: 'reply' },
    { ram: 60 },
    { screenshot: 'after-60s' },
  ],
};
