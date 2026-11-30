// Built by Hari - MIT License
'use strict';
// Turn a sender-supplied file name into one safe name inside the save folder.
// No directories (folder structure is flattened), no control or reserved characters,
// no Windows device names, no trailing dots/spaces, bounded length.
const fs = require('node:fs');
const path = require('node:path');

const RESERVED = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/i;

function sanitizeFileName(input, fallback = 'file') {
  let n = String(input == null ? '' : input).normalize('NFC');
  n = n.split(/[\\/]/).filter((p) => p && p !== '.' && p !== '..').pop() || ''; // basename only
  n = n.replace(/[\u0000-\u001f\u007f<>:"|?*]/g, '_');
  n = n.replace(/^[\s.]+/, '').replace(/[\s.]+$/, '');
  if (!n) return fallback;
  const dot = n.lastIndexOf('.');
  let stem = dot > 0 ? n.slice(0, dot) : n;
  let ext = dot > 0 ? n.slice(dot) : '';
  if (ext.length > 16) { stem = n; ext = ''; }
  if (RESERVED.test(stem)) stem = `_${stem}`;
  if (stem.length + ext.length > 180) stem = stem.slice(0, 180 - ext.length);
  return stem + ext || fallback;
}

// Pick a name that does not exist in `dir` ("a.txt" -> "a (1).txt") and return its full path.
// Never overwrites. The result is guaranteed to stay inside `dir`.
function uniquePath(dir, name) {
  const safe = sanitizeFileName(name);
  const dot = safe.lastIndexOf('.');
  const stem = dot > 0 ? safe.slice(0, dot) : safe;
  const ext = dot > 0 ? safe.slice(dot) : '';
  const root = path.resolve(dir);
  for (let i = 0; i < 10000; i++) {
    const candidate = path.resolve(root, i === 0 ? safe : `${stem} (${i})${ext}`);
    if (path.dirname(candidate) !== root) throw new Error('unsafe_path');
    if (!fs.existsSync(candidate)) return candidate;
  }
  throw new Error('no_free_name');
}

module.exports = { sanitizeFileName, uniquePath };
