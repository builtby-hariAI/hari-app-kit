// Built by Hari - MIT License
import { loadLocale } from './vendor/ui/t.js';
import { configure } from './vendor/ui/appconfig.js';
import { applyTheme } from './vendor/ui/core.js';
import * as settingsUi from './vendor/ui/settings.js';
import * as firstrun from './vendor/ui/firstrun.js';
import './vendor/face/face.js'; // registers <hari-face>

const $ = (id) => document.getElementById(id);
const A = window.assistant;
const BRAIN_LABEL = { 'claude-cli': 'Claude (your logged-in claude app)', local: 'A local model (stub: plug one in)', hub: 'My hub (stub: plug one in)' };
const FACE_BRAIN = { 'claude-cli': 'cloud', local: 'local', hub: 'home' };

let boot; let settingsMount = null;

function add(text, who, via) {
  const d = document.createElement('div');
  d.className = 'msg ' + who;
  d.textContent = text; // textContent only: model output is never treated as HTML
  if (via) { const v = document.createElement('span'); v.className = 'via'; v.textContent = 'answered by ' + via; d.append(v); }
  $('log').append(d); $('log').scrollTop = $('log').scrollHeight;
}

function showProposals(list) {
  for (const p of list || []) {
    const row = document.createElement('div'); row.className = 'ask';
    const span = document.createElement('span'); span.textContent = 'Remember this? ' + p.text;
    const yes = document.createElement('button'); yes.className = 'hu-btn'; yes.textContent = 'Remember';
    const no = document.createElement('button'); no.className = 'hu-btn hu-ghost'; no.textContent = 'No thanks';
    yes.onclick = async () => { await A.memory.confirm(p.id); row.remove(); refreshMemory(); };
    no.onclick = async () => { await A.memory.reject(p.id); row.remove(); };
    row.append(span, yes, no); $('proposals').append(row);
  }
}

async function send(text) {
  if (!text.trim()) return;
  add(text, 'me');
  const face = $('face'); face.state = 'thinking';
  const r = await A.send(text);
  face.state = 'idle';
  if (!r.ok) { add('Sorry, I could not answer. ' + r.error, 'bot'); return; }
  if (r.provider) face.brain = FACE_BRAIN[r.provider] || 'cloud';
  if (r.text) add(r.text, 'bot', r.provider);
  showProposals(r.proposals);
}

async function refreshMemory() {
  const { saved } = await A.memory.list();
  const ul = $('memories'); ul.textContent = '';
  if (!saved.length) { const li = document.createElement('li'); li.textContent = 'Nothing yet. I only remember what you say yes to.'; ul.append(li); }
  for (const m of saved) {
    const li = document.createElement('li'); const s = document.createElement('span'); s.textContent = m.text;
    const b = document.createElement('button'); b.className = 'hu-btn hu-ghost'; b.textContent = 'Forget';
    b.onclick = async () => { await A.memory.forget(m.id); refreshMemory(); };
    li.append(s, b); ul.append(li);
  }
}

function drawBrains() {
  const box = $('brains'); box.textContent = '';
  const order = boot.settings.brainOrder;
  const all = [...order, ...boot.brains.filter((b) => !order.includes(b))];
  all.forEach((id, i) => {
    const row = document.createElement('div'); row.className = 'brain-row';
    const label = document.createElement('label'); const cb = document.createElement('input'); cb.type = 'checkbox'; cb.checked = order.includes(id);
    label.append(cb, ' ' + (BRAIN_LABEL[id] || id));
    const up = document.createElement('button'); up.className = 'hu-btn hu-ghost'; up.textContent = 'Up'; up.disabled = i === 0;
    const commit = async (next) => { boot.settings = await A.kit.settings.set({ brainOrder: next }); drawBrains(); };
    cb.onchange = () => commit(cb.checked ? [...order, id] : order.filter((x) => x !== id));
    // "Up" swaps with the row above; only ticked brains stay in the saved order.
    up.onclick = () => { const l = [...all]; [l[i - 1], l[i]] = [l[i], l[i - 1]]; commit(l.filter((x) => order.includes(x))); };
    row.append(label, up); box.append(row);
  });
}

function showView(name) {
  for (const v of ['chat', 'settings']) { $(v).hidden = v !== name; $('tab-' + v).setAttribute('aria-selected', String(v === name)); }
  if (name === 'settings') {
    if (settingsMount) settingsMount.destroy();
    $('kit-settings').textContent = '';
    settingsMount = settingsUi.mount($('kit-settings'), { api: A.kit });
    drawBrains(); refreshMemory();
  }
}

async function init() {
  boot = await A.boot();
  await loadLocale('vendor/locales/en.json');
  configure({ appName: boot.appName, repo: boot.repo, features: {}, tour: null, ai: null });
  applyTheme(boot.settings.theme);
  document.title = boot.appName;
  $('tab-chat').onclick = () => showView('chat');
  $('tab-settings').onclick = () => showView('settings');
  $('form').onsubmit = (e) => { e.preventDefault(); const v = $('input').value; $('input').value = ''; send(v); };
  $('undo').onclick = async () => { const r = await A.undo(); add(r.ok ? 'Undid ' + r.undone + '.' : r.error, 'bot'); };
  $('edit-personality').onclick = () => A.openPersonality();

  // Push to talk: hold the button or the Space bar (when not typing). Without an engine it just says so.
  const down = async () => { $('face').state = 'listening'; if (!(await A.voice.press())) { $('face').state = 'idle'; add('No speech engine is plugged in yet. See src/core/voice.js.', 'bot'); } };
  const up = async () => { await A.voice.release(); $('face').state = 'idle'; };
  $('talk').addEventListener('pointerdown', down); $('talk').addEventListener('pointerup', up);
  document.addEventListener('keydown', (e) => { if (e.code === 'Space' && !e.repeat && document.activeElement === document.body) { e.preventDefault(); down(); } });
  document.addEventListener('keyup', (e) => { if (e.code === 'Space' && document.activeElement === document.body) up(); });
  A.voice.onText((t) => send(t));

  if (!boot.settings.firstRunDone) {
    showView('settings');
    $('kit-settings').textContent = '';
    settingsMount = firstrun.mount($('kit-settings'), { api: A.kit, onDone: async () => { await A.kit.settings.set({ firstRunDone: true }); boot.settings.firstRunDone = true; showView('chat'); } });
  }
  add('Hi' + (boot.settings.name ? ' ' + boot.settings.name : '') + '. Type /tools to see what I can do without a brain.', 'bot');
}
init();
