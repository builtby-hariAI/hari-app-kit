// Built by Hari - MIT License
// Minimal fake Ollama on 127.0.0.1 (random port). Enough for HariAI: /api/version, /api/tags, /api/generate, /api/chat (ndjson stream).
'use strict';
const http = require('http');

function start({ model = 'mock:1b', reply = 'Hello from the mock model. This reply is streamed in small pieces.' } = {}) {
  const hits = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', async () => {
      hits.push(`${req.method} ${req.url}`);
      const json = (o) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
      if (req.url === '/api/version') return json({ version: '0.0.0-mock' });
      if (req.url === '/api/tags') return json({ models: [{ name: model, model, size: 1, details: {} }] });
      if (req.url === '/api/ps') return json({ models: [] });
      if (req.url === '/api/generate') return json({ model, response: '', done: true });
      if (req.url === '/api/chat') {
        let b = {}; try { b = JSON.parse(body); } catch {}
        res.writeHead(200, { 'content-type': 'application/x-ndjson' });
        if (!b.messages || !b.messages.length) return res.end(JSON.stringify({ model, done: true }) + '\n');
        for (const piece of reply.match(/.{1,6}/g)) { res.write(JSON.stringify({ model, message: { role: 'assistant', content: piece }, done: false }) + '\n'); await new Promise((r) => setTimeout(r, 60)); }
        return res.end(JSON.stringify({ model, message: { role: 'assistant', content: '' }, done: true }) + '\n');
      }
      res.writeHead(404); res.end('{}');
    });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({
    host: `http://127.0.0.1:${server.address().port}`, model, reply, hits, close: () => new Promise((r) => server.close(r)),
  })));
}
module.exports = { start };
