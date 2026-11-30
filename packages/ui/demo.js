// Built by Hari - MIT License
import { loadLocale, addStrings, t } from './t.js';
import { applyTheme } from './core.js';
import { configure } from './appconfig.js';
import { createFakeApi } from './demo-api.js';
import { lineChart } from './theme/chart.js';
import * as firstrun from './firstrun.js';
import * as settings from './settings.js';
import * as badge from './updatebadge.js';

const q = new URLSearchParams(location.search);
await loadLocale('../../locales/en.json');
const withAi = q.get('ai') === '1';
let ai = null;
if (withAi) {
  const [{ createExampleAi }, strings] = await Promise.all([import('./examples/ai-plugin.js'), fetch('examples/en.ai.json').then((r) => r.json())]);
  configure({ appName: 'Demo App', repo: 'builtby-hariAI/hari-app-kit' });
  addStrings(strings);
  ai = createExampleAi(t);
}
configure({ appName: 'Demo App', repo: 'builtby-hariAI/hari-app-kit', features: { deviceSync: true, phoneCompanion: true, setByHari: true }, ai });

applyTheme('system');
const api = createFakeApi();
const stage = document.getElementById('stage');
let cur = null;

function show(name) {
  if (cur) cur.destroy();
  stage.textContent = '';
  if (name === 'firstrun') cur = firstrun.mount(stage, { api, onDone: () => show('settings') });
  else cur = settings.mount(stage, { api });
}
document.querySelectorAll('[data-go]').forEach((b) => b.addEventListener('click', () => show(b.dataset.go)));
document.getElementById('gm').addEventListener('change', (e) => { api.flags.gameMode = e.target.checked; api.emitUpdate({}); });
document.getElementById('theme').addEventListener('click', () => {
  const root = document.documentElement;
  const dark = root.dataset.theme ? root.dataset.theme === 'dark' : matchMedia('(prefers-color-scheme:dark)').matches;
  root.dataset.theme = dark ? 'light' : 'dark';
});
lineChart(document.getElementById('chart'), [31, 38, 35, 44, 41, 52, 49, 58, 63, 61, 70, 74], { labels: ['Sep', 'Oct', 'Nov'], max: 80 });
badge.mount(document.getElementById('badge'), { api, onClick: () => show('settings') });
window.__api = api;
show(q.get('m') || 'firstrun');
