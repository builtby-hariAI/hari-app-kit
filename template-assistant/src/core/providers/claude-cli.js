// Built by Hari - MIT License
'use strict';
// Brain provider that runs the user's own, already logged-in `claude -p` (Claude Code). No API key is stored.
// Safety: shell:false (the prompt is never parsed by a shell), the prompt goes in on stdin (never on the command
// line), the working directory is a fresh EMPTY folder (so the CLI sees none of your files), and a timeout kills it.
const nodeSpawn = require('node:child_process').spawn;
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const MAX_OUT = 1024 * 1024;

// Windows cannot run a .cmd shim without a shell, so look for a real claude.exe on PATH. Pass `bin` to override.
function findClaude(env = process.env, platform = process.platform) {
  const names = platform === 'win32' ? ['claude.exe'] : ['claude'];
  for (const dir of String(env.PATH || env.Path || '').split(path.delimiter)) {
    for (const n of names) {
      const f = path.join(dir, n);
      try { if (fs.statSync(f).isFile()) return f; } catch { /* try the next one */ }
    }
  }
  return null;
}

// args: extra arguments placed BEFORE "-p" (tests use it to run a fake script with node).
function createClaudeCliProvider({ bin, args = [], timeoutMs = 120000, spawn = nodeSpawn, env = process.env, platform = process.platform, tmpRoot = os.tmpdir() } = {}) {
  const exe = () => bin || findClaude(env, platform);
  return {
    id: 'claude-cli',
    async available() { return !!exe(); },
    async ask({ system = '', prompt = '' } = {}) {
      const file = exe();
      if (!file) throw new Error('claude is not installed or not on PATH');
      const cwd = fs.mkdtempSync(path.join(tmpRoot, 'assistant-empty-'));
      const input = (system ? system.trim() + '\n\n---\n\n' : '') + prompt;
      try {
        return await new Promise((resolve, reject) => {
          let out = ''; let err = ''; let done = false; let timedOut = false;
          let timer = null;
          const finish = (fn, v) => { if (done) return; done = true; clearTimeout(timer); fn(v); };
          const child = spawn(file, [...args, '-p', '--output-format', 'text'], { shell: false, cwd, env, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
          timer = setTimeout(() => {
            timedOut = true;
            try { child.kill('SIGKILL'); } catch { /* already gone */ }
            finish(reject, new Error(`claude timed out after ${timeoutMs} ms and was stopped`));
          }, timeoutMs);
          child.stdout.on('data', (d) => {
            out += d;
            if (out.length > MAX_OUT) { try { child.kill('SIGKILL'); } catch { /* gone */ } finish(reject, new Error('claude answer too large')); }
          });
          child.stderr.on('data', (d) => { if (err.length < 4000) err += d; });
          child.on('error', (e) => finish(reject, e));
          child.on('close', (code) => {
            if (timedOut) return;
            if (code === 0) finish(resolve, { text: out.trim() });
            else finish(reject, new Error(`claude exited with code ${code}: ${err.trim().slice(0, 300)}`));
          });
          child.stdin.on('error', () => { /* child died early: 'close' reports it */ });
          child.stdin.end(input);
        });
      } finally { fs.rm(cwd, { recursive: true, force: true }, () => {}); }
    },
  };
}

module.exports = { createClaudeCliProvider, findClaude };
