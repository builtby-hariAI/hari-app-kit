// Built by Hari - MIT License
'use strict';
// The personality is a plain Markdown file the USER writes. We only read it (never write it) and cap its size.
const fs = require('node:fs');

const MAX = 8000;
const FALLBACK = 'You are a helpful personal assistant. Keep answers short. Say so when you do not know. Never save anything about the user without asking first.';

function loadPersonality(file) {
  try { const t = fs.readFileSync(file, 'utf8').trim(); return t ? t.slice(0, MAX) : FALLBACK; } catch { return FALLBACK; }
}
module.exports = { loadPersonality, FALLBACK, MAX };
