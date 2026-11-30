// Built by Hari - MIT License
'use strict';
// Markdown report generator. Pure: takes the run data, returns {markdown}. No timestamps inside findings text, so reruns diff cleanly.
const SEV = { high: 0, medium: 1, low: 2 };
const esc = (s) => String(s == null ? '' : s).replace(/\|/g, '\|').replace(/\r?\n/g, ' ');
const rel = (p) => String(p).replace(/^.*?\/_wt\//, '_wt/').replace(/^.*?\/hari-app-kit\//, 'hari-app-kit/');

function render({ results, findings, sources, ms, node, platform }) {
  const L = [];
  const pass = results.filter((r) => r.status === 'PASS').length;
  const checks = results.reduce((n, r) => n + r.checks.length, 0);
  L.push('# Cross-device backend E2E report (PC <-> Mac hub)', '');
  L.push(`Result: **${pass}/${results.length} scenarios passed**, ${checks} checks, **${findings.filter((f) => f.kind === 'bug').length} bug(s)** and **${findings.filter((f) => f.kind === 'gap').length} gap(s)** found in product code (not fixed here). Run took ${(ms / 1000).toFixed(1)} s on ${platform}, Node ${node}.`, '');
  L.push('Local only: loopback 127.0.0.1, one port per simulated device, one Node process per device, mock model (no Ollama), no 0.0.0.0 bind (a guard in every device process refuses it).', '');

  L.push('## Code under test (real implementations, required by path, not copied)', '');
  L.push('| Component | Worktree | Branch | Commit | Uncommitted files |', '|---|---|---|---|---|');
  for (const r of sources.repos) L.push(`| ${esc(r.label)} | \`${esc(rel(String(r.dir).split("\\").join("/")))}\` | ${esc(r.branch)} | \`${esc(r.commit)}\` ${esc(r.subject ? '- ' + r.subject.slice(0, 60) : '')} | ${r.dirtyFiles == null ? '?' : r.dirtyFiles} |`);
  const s = sources.sync;
  const usedPath = esc(rel(String(s.use).split('\\').join('/')));
  const verdict = s.newerCommittedAhead > 0
    ? 'USED: roles, hub wipe, tombstones, Trash and brain-over-sync are exercised'
    : 'NOT used (nothing committed ahead of the integration branch); tombstone/role/brain-over-sync scenarios then report gaps';
  L.push('', 'Sync implementation used: `' + usedPath + '`. The hariai-sync worktree (branch ' + esc(s.newer.branch) + ', HEAD `' + esc(s.newer.commit) + '`, ' + s.newer.dirtyFiles + ' uncommitted file(s)) is ' + s.newerCommittedAhead + ' commit(s) ahead of the integration branch (`' + esc(s.base.commit) + '`), so it is ' + verdict + '.', '');

  L.push('## Scenarios', '', '| # | Scenario | Result | Checks | Product findings |', '|---|---|---|---|---|');
  for (const r of results) {
    const n = findings.filter((f) => f.scenario === r.id).length;
    L.push(`| ${r.id} | ${esc(r.title)} | ${r.status} | ${r.checks.filter((c) => c.pass).length}/${r.checks.length} | ${n} |`);
  }

  const sorted = [...findings].sort((a, b) => (SEV[a.severity] ?? 3) - (SEV[b.severity] ?? 3) || a.scenario.localeCompare(b.scenario));
  const uniq = []; const seen = new Set();
  for (const f of sorted) { const k = f.title; if (seen.has(k)) continue; seen.add(k); uniq.push(f); }
  L.push('', '## Product findings (bugs and gaps; product code was NOT changed)', '');
  if (!uniq.length) L.push('None.');
  else {
    L.push('| # | Kind | Severity | Finding | Where (file:line) | Seen in |', '|---|---|---|---|---|---|');
    uniq.forEach((f, i) => L.push(`| ${i + 1} | ${f.kind} | ${f.severity || '-'} | ${esc(f.title)} | \`${esc(rel(f.where))}\` | ${esc(sorted.filter((x) => x.title === f.title).map((x) => x.scenario).filter((v, j, a) => a.indexOf(v) === j).join(', '))} |`));
    L.push('');
    uniq.forEach((f, i) => L.push(`${i + 1}. **${esc(f.title)}** (${f.kind}, ${f.severity || '-'}) at \`${esc(rel(f.where))}\`. ${esc(f.detail || '')}`));
  }

  L.push('', '## Loopback evidence (every listening socket, per scenario)', '', '| Scenario | Device | Listening on | Refused by guard |', '|---|---|---|---|');
  for (const r of results) for (const b of r.binds) {
    const uniqB = [...new Set(b.binds.map((x) => `${x.address}:${x.port}`))];
    L.push(`| ${r.id} | ${esc(b.device)} | ${esc(uniqB.join(', ') || '-')} | ${esc(b.refused.map((x) => x.api + ' ' + x.host).join(', ') || 'none')} |`);
  }
  const nonLoop = results.flatMap((r) => r.binds.flatMap((b) => b.binds.filter((x) => x.address !== '127.0.0.1' && x.address !== '::1')));
  L.push('', nonLoop.length ? `**WARNING: ${nonLoop.length} non-loopback bind(s) seen.**` : 'All binds were 127.0.0.1.');

  L.push('', '## Scenario detail', '');
  for (const r of results) {
    L.push(`### ${r.id} ${r.title} - ${r.status}`, '', `Covers: ${(r.covers || []).join(', ')}`, '');
    for (const c of r.checks) L.push(`- ${c.pass ? (c.product && c.product !== 'ok' ? `FINDING (${c.product})` : 'ok') : '**FAIL**'}: ${esc(c.label)}${c.detail ? ' (' + esc(c.detail) + ')' : ''}`);
    for (const n of r.notes || []) L.push(`- note: ${esc(n)}`);
    if (r.error) L.push('', '```', r.error, '```');
    L.push('');
  }
  return { markdown: L.join('\n') + '\n' };
}

module.exports = { render };
