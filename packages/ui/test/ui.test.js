// Built by Hari - MIT License
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { t, setStrings, setDefaults } from '../t.js';
import { normalize, applyPatch, tabsFor, showBuiltBy, badgeView } from '../state.js';
import { configure } from '../appconfig.js';
import { issueUrl } from '../report.js';
import { lineChartSvg } from '../theme/chart.js';

test('t(): replaces vars, defaults, missing keys', () => {
  setStrings({ a: 'Hi {name} from {app}', b: 'Plain' });
  setDefaults({ app: 'Demo' });
  assert.equal(t('a', { name: 'Hari' }), 'Hi Hari from Demo');
  assert.equal(t('a', { name: 'Hari', app: 'X' }), 'Hi Hari from X');
  assert.equal(t('a'), 'Hi {name} from Demo');
  assert.equal(t('missing.key'), 'missing.key');
  assert.equal(t('toString'), 'toString');
});

test('settings state: defaults, clamping, patches', () => {
  const s = normalize({ theme: 'neon', channel: 'nightly', name: 'x'.repeat(99) });
  assert.equal(s.theme, 'system'); assert.equal(s.channel, 'stable'); assert.equal(s.name.length, 40);
  assert.equal(normalize().showBuiltByHari, true);
  const p = applyPatch(s, { channel: 'beta', showBuiltByHari: false });
  assert.equal(p.channel, 'beta'); assert.equal(p.showBuiltByHari, false);
});

test('Built by Hari footer follows the setting but About always shows it', () => {
  const off = normalize({ showBuiltByHari: false });
  assert.equal(showBuiltBy(off, 'appearance'), false);
  assert.equal(showBuiltBy(off, 'about'), true);
  assert.equal(showBuiltBy(normalize(), 'updates'), true);
});

test('AI tab only with an ai plugin', () => {
  assert.ok(!tabsFor(configure({ appName: 'A' })).includes('ai'));
  assert.ok(tabsFor({ ai: {} }).includes('ai'));
});

test('update badge: ready, paused in Game Mode, hidden otherwise', () => {
  assert.equal(badgeView({ state: 'ready' }).kind, 'ready');
  assert.equal(badgeView({ state: 'paused' }).kind, 'paused');
  assert.equal(badgeView({ state: 'idle', paused: true }).kind, 'paused');
  assert.equal(badgeView({ state: 'none' }).hidden, true);
});

test('report issue URL targets the configured repo and stays short', () => {
  const { url } = issueUrl('me/app', 'T', 'x'.repeat(20000));
  assert.ok(url.startsWith('https://github.com/me/app/issues/new?'));
  assert.ok(url.length <= 7200);
});

test('locale file has no AI text and chart helper renders', () => {
  const en = readFileSync(new URL('../../../locales/en.json', import.meta.url), 'utf8');
  assert.ok(!/\b(model|Ollama|wizard|uncensored)\b/i.test(en));
  assert.match(lineChartSvg([1, 2, 3], { labels: ['a', 'b'] }), /class="ln"/);
});
