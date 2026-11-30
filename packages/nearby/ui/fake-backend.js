// Built by Hari - MIT License
// A pretend Nearby backend for demos and UI tests: same surface as createNearby, no network.
export function createFakeBackend() {
  const subs = { peers: [], progress: [] };
  let peers = [
    { id: 'ls:1', alias: 'Alex's iPhone', deviceType: 'mobile', deviceModel: 'Apple', transports: ['localsend'], address: '192.168.1.40', port: 53317 },
    { id: 'ls:2', alias: 'Living Room Mac', deviceType: 'desktop', deviceModel: 'macOS', transports: ['localsend', 'taildrop'], address: '192.168.1.12', port: 53317 },
    { id: 'ts:pixel', alias: 'pixel', deviceType: 'mobile', deviceModel: 'Android', transports: ['taildrop'], address: '100.64.0.9', port: null },
  ];
  const emit = (n, v) => subs[n].forEach((f) => f(v));
  return {
    listPeers: () => peers.slice(),
    async refreshPeers() { await new Promise((r) => setTimeout(r, 400)); return peers.slice(); },
    async addPeerByAddress(text) {
      if (!/^[\w.-]+(:\d+)?$/.test(text.trim())) throw new Error('bad_address');
      if (text.includes('nothing')) throw new Error('not_found');
      peers = peers.concat({ id: `m:${text}`, alias: text.trim(), deviceType: 'desktop', transports: ['localsend'], address: text.trim(), port: 53317 });
      emit('peers', peers.slice());
    },
    async send(files, peer) {
      if (peer.alias === 'pixel') { const e = new Error('rejected'); e.code = 'rejected'; await new Promise((r) => setTimeout(r, 600)); throw e; }
      for (const f of files) {
        for (let i = 1; i <= 10; i++) { await new Promise((r) => setTimeout(r, 80)); emit('progress', { direction: 'send', fileName: f.name, bytes: Math.round((f.size * i) / 10), total: f.size }); }
      }
      return { sent: files.map((f) => f.name), skipped: [] };
    },
    on(name, fn) { subs[name].push(fn); return () => { subs[name] = subs[name].filter((x) => x !== fn); }; },
    onProgressHook: null,
    emit,
  };
}
