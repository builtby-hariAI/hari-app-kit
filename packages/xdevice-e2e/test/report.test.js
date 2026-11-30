// Built by Hari - MIT License
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { render } = require('../lib/report');

const sources = { sync: { use: 'G:/x/_wt/hariai-sync/win/services/sync', base: { commit: 'aaa' }, newer: { branch: 'b', commit: 'bbb', dirtyFiles: 0 }, newerCommittedAhead: 1 }, repos: [{ label: 'r', dir: 'G:/x/_wt/r', branch: 'main', commit: 'abc', subject: 's', dirtyFiles: 0 }] };

test('report lists findings once, sorted by severity, with file:line', () => {
  const { markdown } = render({ sources, ms: 1000, node: 'v0', platform: 'test',
    results: [{ id: 'S1', title: 'One', covers: ['a'], status: 'PASS', checks: [{ label: 'ok', pass: true }], notes: [], binds: [{ device: 'd', binds: [{ address: '127.0.0.1', port: 1 }], refused: [] }] }],
    findings: [
      { kind: 'bug', severity: 'low', title: 'Low one', where: 'G:/x/_wt/p/a.js:10', scenario: 'S1' },
      { kind: 'bug', severity: 'high', title: 'High one', where: 'G:/x/_wt/p/b.js:20', scenario: 'S1' },
      { kind: 'bug', severity: 'low', title: 'Low one', where: 'G:/x/_wt/p/a.js:10', scenario: 'S2' }] });
  assert.ok(markdown.indexOf('High one') < markdown.indexOf('Low one'));
  assert.equal((markdown.match(/\| Low one \|/g) || []).length, 1);
  assert.match(markdown, /_wt\/p\/b\.js:20/);
  assert.match(markdown, /All binds were 127\.0\.0\.1/);
  assert.match(markdown, /2 bug\(s\)|\*\*3 bug\(s\)\*\*/);
});

test('a non-loopback bind is called out', () => {
  const { markdown } = render({ sources, ms: 1, node: 'v0', platform: 't', findings: [],
    results: [{ id: 'S1', title: 'One', status: 'PASS', checks: [], notes: [], binds: [{ device: 'd', binds: [{ address: '0.0.0.0', port: 9 }], refused: [] }] }] });
  assert.match(markdown, /WARNING: 1 non-loopback bind/);
});
