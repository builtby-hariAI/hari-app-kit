// Built by Hari - MIT License
'use strict';
// Manual interop check against a running LocalSend app (not part of `npm test`).
//   node scripts/interop.js [port]
// Starts a Nearby receiver on a DIFFERENT port than LocalSend's 53317, lists discovered peers,
// then sends one generated text file to the first LocalSend peer (waits up to 60 s for Accept).
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createNearby } = require('../src');

const port = Number(process.argv[2]) || 53399;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nearby-interop-'));
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

(async () => {
  const n = createNearby({
    name: 'Nearby Interop Test', port, downloadsDir: path.join(dir, 'in'), tailscale: false,
    allowPublicProfile: process.env.NEARBY_ALLOW_PUBLIC === '1', // this PC's LAN is marked Public; opt in for the test only
    onIncoming: (offer) => { log('incoming offer (declining):', JSON.stringify(offer.from.alias), offer.files.map((f) => f.name)); return false; },
  });
  n.on('peers', (l) => log('peers:', l.map((p) => `${p.alias}@${p.address}:${p.port}/${p.protocol} (${p.deviceModel || '?'})`).join(', ')));
  n.on('event', (e) => log('event', JSON.stringify(e)));
  const st = await n.start();
  log('listening', JSON.stringify(st.addresses), 'port', st.port, 'fp', st.fingerprint.slice(0, 12));
  for (let i = 0; i < 3; i++) { await new Promise((r) => setTimeout(r, 2500)); n.refreshPeers(); }
  await new Promise((r) => setTimeout(r, 2500));
  const peers = n.listPeers();
  log('discovered', peers.length, 'peer(s)');
  const target = peers.find((p) => p.port === 53317) || peers[0];
  if (!target) { log('RESULT discovery=none'); n.stop(); return; }
  log('RESULT discovery=ok target', target.alias, target.address, target.port, target.protocol, 'version', target.version);

  const file = path.join(dir, 'nearby-interop-test.txt');
  fs.writeFileSync(file, 'Nearby interop test file, generated locally. Safe to delete.\n');
  const ac = new AbortController();
  const timer = setTimeout(() => { log('60 s passed with no Accept; stopping'); ac.abort(); }, 60000);
  log('sending nearby-interop-test.txt ... (click Accept in LocalSend if asked)');
  try {
    const r = await n.send([file], target, { signal: ac.signal });
    log('RESULT send=ok', JSON.stringify(r));
  } catch (e) {
    log('RESULT send=failed', e.code || e.name, e.message);
  }
  clearTimeout(timer);
  await new Promise((r) => setTimeout(r, 4000)); // leave time to observe LocalSend discovering us
  log('final peer list:', n.listPeers().map((p) => `${p.alias}@${p.address}`).join(', '));
  n.stop();
  fs.rmSync(dir, { recursive: true, force: true });
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
