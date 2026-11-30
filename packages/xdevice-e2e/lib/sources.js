// Built by Hari - MIT License
'use strict';
// Where the REAL implementations live. Nothing is copied: devices require them by path from the worktrees
// of the branches that own them, and the exact commits (plus a dirty flag) go into the report.
//   XDEVICE_PROJECTS overrides the Projects root.
const path = require('node:path');
const fs = require('node:fs');
const { spawnSync } = require('node:child_process');

const PROJECTS = process.env.XDEVICE_PROJECTS || 'G:/Developer/Projects';
const wt = (n) => path.join(PROJECTS, '_wt', n);
const KIT = path.resolve(__dirname, '..', '..', '..'); // this worktree (hari-app-kit)

const SRC = {
  syncDir: path.join(wt('hariai-int'), 'win', 'services', 'sync'),
  brainDir: path.join(wt('hariai-int'), 'win', 'services', 'brain'),
  localApiDir: path.join(wt('hariai-int'), 'win', 'services', 'local-api'),
  linkFile: path.join(wt('hariai-int'), 'win', 'electron', 'pcm.js'),
  settingsFile: path.join(wt('hariai-int'), 'win', 'electron', 'settings.js'),
  pcmApiDir: path.join(wt('pcm-features'), 'electron', 'api'),
  localApiBase: path.join(KIT, 'packages', 'local-api-base'),
  nearbyDir: path.join(KIT, 'packages', 'nearby', 'src'),
};

if (process.env.XDEVICE_SYNC_DIR) SRC.syncDir = process.env.XDEVICE_SYNC_DIR; // set by the runner for child devices

// Newer sync work, only used if it is committed ahead of the integration branch.
const SYNC_NEWER = path.join(wt('hariai-sync'), 'win', 'services', 'sync');

function git(cwd, ...args) {
  const r = spawnSync('git', ['-C', cwd, ...args], { encoding: 'utf8' });
  return r.status === 0 ? r.stdout.trim() : null;
}
function repoInfo(label, dir) {
  const top = git(dir, 'rev-parse', '--show-toplevel');
  if (!top) return { label, dir, commit: null, branch: null, dirty: null };
  const dirty = (git(dir, 'status', '--porcelain', '--', dir) || '').split('\n').filter(Boolean).length;
  return { label, dir, commit: git(dir, 'rev-parse', '--short', 'HEAD'), branch: git(dir, 'rev-parse', '--abbrev-ref', 'HEAD'), subject: git(dir, 'log', '-1', '--format=%s'), dirtyFiles: dirty };
}

// Which sync implementation do we exercise? The newer worktree only if its branch has commits the integration branch lacks.
function chooseSync() {
  const base = repoInfo('hariai-int sync', SRC.syncDir);
  const newer = repoInfo('hariai-sync sync', SYNC_NEWER);
  const ahead = newer.commit && base.commit ? Number(git(SYNC_NEWER, 'rev-list', '--count', `${base.commit}..HEAD`) || 0) : 0;
  return { base, newer, newerCommittedAhead: ahead, use: ahead > 0 ? SYNC_NEWER : SRC.syncDir };
}

function all() {
  const s = chooseSync();
  SRC.syncDir = s.use;
  return {
    sync: s,
    repos: [
      repoInfo('HariAI sync (the implementation actually loaded)', SRC.syncDir),
      repoInfo('HariAI integration (brain, local-api, PcManagerLink, settings)', path.join(wt('hariai-int'), 'win')),
      repoInfo('hari-app-kit (local-api-base, nearby) = this worktree', KIT),
      repoInfo('PC Manager (game_mode, game_detect)', path.join(wt('pcm-features'), 'electron', 'api')),
    ],
  };
}

for (const [k, v] of Object.entries(SRC)) if (!fs.existsSync(v)) SRC[k + '_missing'] = true;
module.exports = { SRC, PROJECTS, KIT, all, chooseSync, git, repoInfo };
