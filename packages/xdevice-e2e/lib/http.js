// Built by Hari - MIT License
'use strict';
// Tiny loopback HTTP client for the harness itself (the "iPhone", and rogue callers that need to set Host/Origin headers fetch() forbids).
const http = require('node:http');
const fs = require('node:fs');

function raw({ port, method = 'GET', path = '/', headers = {}, body, timeout = 8000 }) {
  return new Promise((resolve) => {
    const data = body === undefined ? null : (typeof body === 'string' ? body : JSON.stringify(body));
    const h = { ...headers };
    if (data !== null) h['content-length'] = Buffer.byteLength(data);
    const t0 = Date.now(); const events = [];
    const req = http.request({ host: '127.0.0.1', port, method, path, headers: h, timeout }, (res) => {
      let text = '';
      res.on('data', (c) => { text += c; for (const line of String(c).split('\n')) { if (line.trim()) { try { events.push({ at: Date.now() - t0, ...JSON.parse(line) }); } catch { /* not ndjson */ } } } });
      res.on('end', () => { let json = null; try { json = JSON.parse(text); } catch { /* ndjson or empty */ } resolve({ status: res.statusCode, headers: res.headers, text, json, events }); });
      res.on('error', (e) => resolve({ status: 0, error: e.code || e.message, text, events }));
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', (e) => resolve({ status: 0, error: e.code || e.message, events }));
    if (data !== null) req.write(data);
    req.end();
  });
}

const bearer = (token, extra = {}) => ({ authorization: `Bearer ${token}`, ...extra });
const readToken = (file) => fs.readFileSync(file, 'utf8').trim();

// The "iPhone": a plain HTTP client of a home brain.
function phone(port) {
  return {
    pair: (code, name = 'iPhone') => raw({ port, method: 'POST', path: '/api/pair', body: { code, name } }),
    chat: (token, content = 'hello', extra = {}) => raw({ port, method: 'POST', path: '/api/chat', headers: bearer(token), body: { messages: [{ role: 'user', content }] }, ...extra }),
    status: (token) => raw({ port, path: '/api/status', headers: token ? bearer(token) : {} }),
  };
}

module.exports = { raw, bearer, readToken, phone };
