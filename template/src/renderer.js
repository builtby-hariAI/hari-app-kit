// Built by Hari - MIT License
'use strict';
const $ = (id) => document.getElementById(id);

function showBadge(version) {
  $('badge').hidden = false;
  $('badge').textContent = version ? `Update ready (${version}), installs next launch` : 'Update ready';
}

async function init() {
  const s = await window.app.getState();
  $('version').textContent = s.version;
  $('channel').textContent = s.channel;
  $('about').textContent = s.about.text; // fixed text from the main process, never hidden
  $('beta').checked = s.settings.beta;
  $('footer').checked = s.settings.showBuiltByHari;
  $('foot').hidden = !s.settings.showBuiltByHari;
  if (s.updateReady) showBadge(s.updateReady);

  $('beta').addEventListener('change', (e) => window.app.setSetting('beta', e.target.checked));
  $('game').addEventListener('change', (e) => window.app.setGameMode(e.target.checked));
  $('footer').addEventListener('change', (e) => {
    window.app.setSetting('showBuiltByHari', e.target.checked);
    $('foot').hidden = !e.target.checked;
  });
  $('aboutLink').addEventListener('click', () => window.app.openAboutLink());
  window.app.onUpdateReady((info) => showBadge(info.version));
}

init();
