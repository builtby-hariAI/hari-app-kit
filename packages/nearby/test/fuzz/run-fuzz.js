// Built by Hari - MIT License
'use strict';
// Runs every *.fuzz.test.js under packages/*/test/fuzz with a time budget per target (package); the budget is divided over the target's fuzz loops:
//   node packages/nearby/test/fuzz/run-fuzz.js            quick (what `npm test` does: ~1 s per loop)
//   node packages/nearby/test/fuzz/run-fuzz.js --ci       60 s per target
//   node packages/nearby/test/fuzz/run-fuzz.js --long     10 min per target
//   add  --target=nearby|local-api-base|updater   and   --seed=N
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const args = process.argv.slice(2);
const flag = (n) => (args.find((a) => a.startsWith(`--${n}=`)) || '').split('=')[1];
const mode = args.includes('--long') ? 'long' : args.includes('--ci') ? 'ci' : 'quick';
const targetBudget = { quick: 0, ci: 60000, long: 600000 }[mode];
const packages = path.resolve(__dirname, '..', '..', '..');
const countLoops = (f) => (fs.readFileSync(f, 'utf8').match(/H\.fuzz\(/g) || []).length + 2; // each H.fuzz() call spends its own budget (+2: the loop that runs 3 times)
let failed = 0;
for (const pkg of fs.readdirSync(packages).sort()) {
  if (flag('target') && flag('target') !== pkg) continue;
  const dir = path.join(packages, pkg, 'test', 'fuzz');
  if (!fs.existsSync(dir)) continue;
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.fuzz.test.js')).sort().map((f) => path.join(dir, f));
  if (!files.length) continue;
  const loops = files.reduce((a, f) => a + countLoops(f), 0);
  const perLoop = mode === 'quick' ? 1000 : Math.max(200, Math.floor(targetBudget / loops));
  console.log(`== fuzz ${pkg}: ${files.length} file(s), mode ${mode}, ${perLoop} ms per loop`);
  const env = { ...process.env, FUZZ_BUDGET_MS: String(perLoop) };
  if (flag('seed')) env.FUZZ_SEED = flag('seed');
  const r = spawnSync(process.execPath, ['--test', '--test-concurrency=1', '--test-timeout=' + (mode === 'quick' ? 120000 : targetBudget * 2), ...files], { cwd: path.join(packages, pkg), stdio: 'inherit', env });
  if (r.status !== 0) { failed++; console.log(`!! fuzz ${pkg} FAILED`); }
}
console.log(failed ? `\nfuzz FAILED in ${failed} target(s)` : '\nfuzz OK');
process.exit(failed ? 1 : 0);
