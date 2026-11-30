// Built by Hari - MIT License
'use strict';
// Read-only snapshot of the HariAI Windows backend (sync, brain, local-api, ai/core) copied into a temp folder, so the fuzz
// tests can require it by path without ever writing into, or being changed under them by, the HariAI worktree.
//   HARIAI_WIN=<path to HariAI/win>  overrides the default location. When the folder is missing the HariAI tests skip.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const DEFAULT = 'G:\\Developer\\Projects\\_wt\\hariai-int\\win';
let cached;

function locate() {
  const src = process.env.HARIAI_WIN || DEFAULT;
  return fs.existsSync(path.join(src, 'services', 'sync', 'index.js')) ? src : null;
}

/** @returns {{root:string, services:string, core:string, phone:string}|null} paths inside the private copy, or null when HariAI is not available */
function hariAi() {
  if (cached !== undefined) return cached;
  const src = locate();
  if (!src) return (cached = null);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'fz-hariai-'));
  const keep = (p) => { const b = path.basename(p); return b !== 'node_modules' && b !== 'test' && b !== 'dist' && b !== '.git'; };
  fs.cpSync(path.join(src, 'services'), path.join(root, 'services'), { recursive: true, filter: keep });
  fs.cpSync(path.join(src, 'ai', 'core', 'src'), path.join(root, 'ai', 'core', 'src'), { recursive: true, filter: keep });
  fs.mkdirSync(path.join(root, 'phone'));
  fs.writeFileSync(path.join(root, 'phone', 'index.html'), '<!doctype html><title>phone</title>');
  process.on('exit', () => { try { fs.rmSync(root, { recursive: true, force: true }); } catch { /* temp */ } });
  return (cached = { root, services: path.join(root, 'services'), core: path.join(root, 'ai', 'core', 'src'), phone: path.join(root, 'phone') });
}

module.exports = { hariAi };
