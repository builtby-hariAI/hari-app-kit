// Built by Hari - MIT License
// e2e runner: node run.js scenarios/<name>.js [--ram N]
// Launches an Electron app with a throwaway profile, runs the scenario steps, writes screenshots + report.md
// under out/<scenario>-<timestamp>/. Local only: no network beyond 127.0.0.1 mocks the scenario starts.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { _electron: electron } = require('playwright-core');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Sum working set (MB) of a pid and all its descendants (Windows: CIM; elsewhere: ps). */
function treeRamMB(rootPid) {
  let rows;
  if (process.platform === 'win32') {
    const out = execFileSync('powershell', ['-NoProfile', '-Command',
      'Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,WorkingSetSize | ConvertTo-Json -Compress'], { encoding: 'utf8', maxBuffer: 1 << 25 });
    rows = JSON.parse(out).map((r) => ({ pid: r.ProcessId, ppid: r.ParentProcessId, bytes: r.WorkingSetSize }));
  } else {
    rows = execFileSync('ps', ['-axo', 'pid=,ppid=,rss='], { encoding: 'utf8' }).trim().split('\n')
      .map((l) => l.trim().split(/\s+/).map(Number)).map(([pid, ppid, kb]) => ({ pid, ppid, bytes: kb * 1024 }));
  }
  const kids = new Map();
  for (const r of rows) (kids.get(r.ppid) || kids.set(r.ppid, []).get(r.ppid)).push(r);
  let total = 0, n = 0; const stack = [rootPid];
  while (stack.length) { const p = stack.pop(); const me = rows.find((r) => r.pid === p); if (me) { total += me.bytes; n++; } for (const k of kids.get(p) || []) stack.push(k.pid); }
  return { mb: Math.round(total / 1048576), procs: n };
}

function locate(page, spec) {
  if (spec.role) return page.getByRole(spec.role, spec.name ? { name: spec.name } : {}).first();
  if (spec.label) return page.getByLabel(spec.label).first();
  if (spec.placeholder) return page.getByPlaceholder(spec.placeholder).first();
  if (spec.css) return page.locator(spec.css).first();
  if (spec.text) return page.getByText(spec.text).first();
  throw new Error('bad locator ' + JSON.stringify(spec));
}

async function main() {
  const file = process.argv[2];
  if (!file) { console.error('usage: node run.js scenarios/<name>.js'); process.exit(2); }
  const ramArg = process.argv.indexOf('--ram');
  const scenario = require(path.resolve(file));
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const outDir = path.join(__dirname, 'out', `${scenario.name}-${stamp}`);
  fs.mkdirSync(outDir, { recursive: true });
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), `e2e-${scenario.name}-`));
  const ctx = { outDir, userData, log: [], extra: {} };
  const results = []; const shots = []; const rams = [];
  let app, page, failed = false;
  const rec = (ok, name, detail = '') => { results.push({ ok, name, detail }); console.log(`${ok ? 'PASS' : 'FAIL'} ${name} ${detail}`); };

  try {
    if (scenario.setup) await scenario.setup(ctx);
    const appDir = path.resolve(scenario.appDir);
    const exe = require(require.resolve('electron', { paths: [appDir] }));   // the app's own electron binary
    const env = { ...process.env, ...(scenario.env ? scenario.env(ctx) : {}) };
    delete env.ELECTRON_RUN_AS_NODE;
    app = await electron.launch({ executablePath: exe, args: [appDir, `--user-data-dir=${userData}`], env, timeout: 60000 });
    page = await app.firstWindow();
    await page.waitForLoadState('domcontentloaded'); await sleep(1000);
    page.on('pageerror', (e) => ctx.log.push('pageerror: ' + e.message));
    page.on('console', (m) => { if (m.type() === 'error') ctx.log.push('console.error: ' + m.text()); });
    rec(true, 'app launched', `pid ${app.process().pid}, title "${await page.title().catch(() => "?")}"`);
    ctx.app = app; ctx.page = page;

    let shotN = 0;
    const shot = async (name) => { const f = path.join(outDir, `${String(++shotN).padStart(2, '0')}-${name}.png`); await page.screenshot({ path: f }); shots.push(f); };
    for (const step of scenario.steps) {
      const label = step.label || Object.keys(step).find((k) => k !== 'timeout') ;
      try {
        const to = step.timeout || 15000;
        if (step.click) await locate(page, step.click).click({ timeout: to });
        else if (step.type) await locate(page, step.type).fill(step.type.text, { timeout: to });
        else if (step.press) await page.keyboard.press(step.press);
        else if (step.expect) await locate(page, step.expect).waitFor({ state: 'visible', timeout: to });
        else if (step.expectNumber) {   // a locator whose text contains a digit
          const loc = locate(page, step.expectNumber); await loc.waitFor({ timeout: to });
          const t0 = Date.now(); let t = '';
          while (!/\d/.test(t = await loc.innerText())) { if (Date.now() - t0 > to) throw new Error(`no number, last text "${t}"`); await sleep(250); }
          step.label = `${label}: "${t.replace(/\s+/g, ' ').slice(0, 40)}"`;
        }
        else if (step.screenshot) await shot(step.screenshot);
        else if (step.wait) await sleep(step.wait);
        else if (step.ram !== undefined) {
          const secs = ramArg > 0 ? Number(process.argv[ramArg + 1]) : step.ram;
          await sleep(secs * 1000);
          const r = treeRamMB(app.process().pid); rams.push({ secs, ...r });
          step.label = `RAM after ${secs}s: ${r.mb} MB across ${r.procs} processes`;
        }
        else if (step.fn) await step.fn(ctx, page, app);
        else throw new Error('unknown step');
        rec(true, step.label || label);
      } catch (e) { rec(false, step.label || label, e.message.split('\n')[0]); await shot('FAIL').catch(() => {}); failed = true; if (!step.soft) break; }
    }
  } catch (e) { rec(false, 'harness', e.message.split('\n')[0]); failed = true; }
  finally {
    try { if (app) await app.close(); } catch {}
    try { if (scenario.teardown) await scenario.teardown(ctx); } catch {}
    try { fs.rmSync(userData, { recursive: true, force: true }); } catch {}
  }

  const md = [`# e2e: ${scenario.name}`, '', `- when: ${new Date().toISOString()}`, `- result: **${failed ? 'FAIL' : 'PASS'}**`, `- profile: temp dir (deleted after run)`, '',
    '| | step | detail |', '|---|---|---|', ...results.map((r) => `| ${r.ok ? 'pass' : 'FAIL'} | ${r.name} | ${r.detail.replace(/\|/g, '/')} |`), '',
    '## RAM (process tree, working set; shared pages counted per process so this overstates)', ...rams.map((r) => `- after ${r.secs}s: ${r.mb} MB, ${r.procs} processes`), '',
    '## Screenshots', ...shots.map((s) => `- ${s}`), '', ctx.log.length ? '## Page errors\n' + ctx.log.slice(0, 20).map((l) => '- ' + l).join('\n') : ''].join('\n');
  fs.writeFileSync(path.join(outDir, 'report.md'), md);
  console.log('report:', path.join(outDir, 'report.md'));
  process.exit(failed ? 1 : 0);
}
main();
