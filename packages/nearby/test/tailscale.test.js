// Built by Hari - MIT License
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const ts = require('../src/tailscale');
const { createNearby } = require('../src');

const STATUS = {
  BackendState: 'Running',
  Self: { HostName: 'pc', UserID: 1, TailscaleIPs: ['100.64.0.1'] },
  Peer: {
    a: { HostName: 'mac', UserID: 1, Online: true, TailscaleIPs: ['100.64.0.2'], OS: 'macOS', DNSName: 'mac.t.ts.net.' },
    b: { HostName: 'friend', UserID: 2, Online: true, TailscaleIPs: ['100.64.0.3'] },
    c: { HostName: 'off', UserID: 1, Online: false, TailscaleIPs: ['100.64.0.4'] },
  },
};

test('parseStatus keeps own online peers only', () => {
  const s = ts.parseStatus(STATUS);
  assert.deepEqual(s.peers.map((p) => p.name), ['mac']);
  assert.equal(s.self.ip, '100.64.0.1');
});

test('taildropSend builds `file cp` args and rejects odd targets', async () => {
  const calls = [];
  await ts.taildropSend(['C:\\a.txt'], 'mac', { exec: async (f, a) => { calls.push(a); return ''; }, candidates: ['tailscale'] });
  assert.deepEqual(calls[0], ['file', 'cp', 'C:\\a.txt', 'mac:']);
  await assert.rejects(ts.taildropSend(['a'], 'mac; rm -rf', { exec: async () => '', candidates: ['t'] }), /bad_target/);
});

test('missing tailscale gives tailscale_unavailable', async () => {
  const exec = async () => { throw Object.assign(new Error('x'), { code: 'ENOENT' }); };
  await assert.rejects(ts.getStatus({ exec, candidates: ['a', 'b'] }), /tailscale_unavailable/);
});

test('Taildrop receive goes through the accept hook and safe names', async () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'nearby-td-'));
  try {
    const exec = async (f, args) => {
      if (args[0] === 'file' && args[1] === 'get') {
        fs.writeFileSync(path.join(args[3], 'keep.txt'), 'hi');
        fs.writeFileSync(path.join(args[3], 'drop.txt'), 'no');
      }
      return '';
    };
    const n = createNearby({ name: 'T', downloadsDir: d, exec, tailscaleCandidates: ['tailscale'], onIncoming: (offer) => offer.files.filter((f) => f.name === 'keep.txt').map((f) => f.id) });
    const saved = await n.checkTaildrop();
    assert.deepEqual(saved.map((p) => path.basename(p)), ['keep.txt']);
    assert.equal(fs.readFileSync(saved[0], 'utf8'), 'hi');
    assert.ok(!fs.existsSync(path.join(d, '.taildrop-staging', 'drop.txt')));
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});

test('device list merges tailscale peers', async () => {
  const exec = async () => JSON.stringify(STATUS);
  const n = createNearby({ name: 'T', downloadsDir: os.tmpdir(), exec, tailscaleCandidates: ['tailscale'], multicast: false, probeTailscalePeers: false, bindAddresses: ['127.0.0.1'], port: 0 });
  await n.start();
  await n.refreshPeers();
  const l = n.listPeers();
  assert.ok(l.some((p) => p.alias === 'mac' && p.transports.includes('taildrop')));
  n.stop();
});
