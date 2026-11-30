// Built by Hari - MIT License
'use strict';
// npm run xdevice  ->  runs every scenario, writes reports/xdevice-report.md (+ .json), exits 1 only if the HARNESS or an expectation failed
// (product bugs found are listed in the report; they do not fail the command).
//   node run.js S03 S05      run only those scenarios
//   XDEVICE_KEEP=1           keep the .work folder of device data
const fs = require('node:fs');
const path = require('node:path');
const { runScenario, WORK_ROOT } = require('./lib/harness');
const sources = require('./lib/sources');
const { render } = require('./lib/report');

(async () => {
  const only = process.argv.slice(2).map((s) => s.toUpperCase());
  const files = fs.readdirSync(path.join(__dirname, 'scenarios')).filter((f) => /^s\d+.*\.js$/.test(f)).sort();
  const scenarios = files.map((f) => require(path.join(__dirname, 'scenarios', f))).filter((s) => !only.length || only.includes(s.id));
  const runDir = path.join(WORK_ROOT, `run-${Date.now()}`);
  fs.mkdirSync(runDir, { recursive: true });
  const src = sources.all();
  const findings = []; const results = []; const devicesSeen = [];
  const t0 = Date.now();
  for (const scn of scenarios) {
    process.stdout.write(`${scn.id} ${scn.title} ... `);
    const r = await runScenario(scn, runDir, findings, devicesSeen);
    results.push(r);
    console.log(`${r.status} (${r.ms} ms, ${r.checks.length} checks${r.status !== 'PASS' ? '' : ''})`);
    for (const c of r.checks.filter((c) => !c.pass)) console.log(`   FAILED: ${c.label}${c.detail ? ' -> ' + c.detail : ''}`);
    if (r.error) console.log('   ' + r.error.split('\n').join('\n   '));
  }
  const md = render({ results, findings, sources: src, ms: Date.now() - t0, node: process.version, platform: `${process.platform} ${process.arch}` });
  const outDir = path.join(__dirname, 'reports'); fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, 'xdevice-report.md'), md.markdown);
  fs.writeFileSync(path.join(outDir, 'xdevice-report.json'), JSON.stringify({ results, findings, sources: src }, null, 2));
  if (!process.env.XDEVICE_KEEP) fs.rmSync(runDir, { recursive: true, force: true });
  const bad = results.filter((r) => r.status !== 'PASS');
  console.log(`\n${results.length - bad.length}/${results.length} scenarios passed, ${findings.length} product finding(s) -> reports/xdevice-report.md`);
  process.exit(bad.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
