// Built by Hari - MIT License
'use strict';
// A fake `claude` for tests. Mode comes from FAKE_MODE: echo | hang | fail. Writes its pid, cwd and args to FAKE_INFO.
const fs = require('node:fs');
if (process.env.FAKE_INFO) fs.writeFileSync(process.env.FAKE_INFO, JSON.stringify({ pid: process.pid, cwd: process.cwd(), argv: process.argv.slice(2) }));
const mode = process.env.FAKE_MODE || 'echo';
if (mode === 'hang') {
  setInterval(() => {}, 1000);
} else {
  let input = '';
  process.stdin.on('data', (d) => { input += d; });
  process.stdin.on('end', () => {
    if (mode === 'fail') { process.stderr.write('boom'); process.exit(3); }
    process.stdout.write('echo:' + input);
  });
}
