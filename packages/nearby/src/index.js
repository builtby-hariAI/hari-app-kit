// Built by Hari - MIT License
'use strict';
// createNearby: AirDrop-style sharing for Hari's apps.
//   const n = createNearby({ name, downloadsDir, onIncoming, onProgress });
//   await n.start();  n.listPeers();  await n.send(files, peer);  n.stop();
// Speaks LocalSend protocol v2 (so the free LocalSend apps interoperate) and can hand files to the
// owner's own Tailscale devices with Taildrop. Nothing runs until start(); stop() closes everything.
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');
const { EventEmitter } = require('node:events');
const P = require('./protocol');
const { loadOrCreateIdentity } = require('./cert');
const { createReceiver } = require('./server');
const { createDiscovery, probe, scanSubnets } = require('./discovery');
const client = require('./client');
const iface = require('./interfaces');
const ts = require('./tailscale');
const { sanitizeFileName, uniquePath } = require('./safe-name');
const { markReceived } = require('./motw');

const defaultDownloads = () => path.join(os.homedir(), 'Downloads', 'Nearby');

function createNearby(options = {}) {
  const o = {
    name: 'Nearby', downloadsDir: defaultDownloads, port: P.DEFAULT_PORT, pin: undefined, // pin: undefined = random PIN for devices that are not trusted; false = off; string = fixed
    multicast: true, tailscale: true, taildropPollMs: 0, allowPublicProfile: false, includeLoopback: false,
    deviceType: 'desktop', deviceModel: os.platform(), ...options,
  };
  const ev = new EventEmitter();
  const identity = loadOrCreateIdentity(o.identityDir);
  const newPin = () => String(require('node:crypto').randomInt(0, 1000000)).padStart(6, '0');
  let pin = o.pin === false ? null : (typeof o.pin === 'string' && o.pin ? o.pin : newPin());
  const trustedFps = new Set((o.trustedFingerprints || []).map((x) => String(x).toLowerCase()));
  const isTrusted = (fp) => trustedFps.has(String(fp).toLowerCase()) || (typeof o.isTrusted === 'function' && !!o.isTrusted(fp));
  const peers = new Map(); // key -> peer
  let receiver = null; let discovery = null; let targets = []; let port = null; let started = false; let pollTimer = null;
  const ownInfo = () => P.makeInfo({ alias: String(o.name).slice(0, 64), fingerprint: identity.fingerprint, port, protocol: o.useHttp ? 'http' : 'https', deviceModel: o.deviceModel, deviceType: o.deviceType });
  const dir = () => path.resolve(typeof o.downloadsDir === 'function' ? o.downloadsDir() : o.downloadsDir);
  const tsOpts = () => ({ exec: o.exec, candidates: o.tailscaleCandidates });
  const emitEvent = (e) => ev.emit('event', e);

  function addPeer(p) {
    if (!p || p.fingerprint === identity.fingerprint || !p.port) return;
    const key = `ls:${p.fingerprint}`;
    const prev = peers.get(key);
    peers.set(key, { ...(prev || {}), ...p, id: key, source: prev ? prev.source : 'localsend', transports: ['localsend'], lastSeen: Date.now() });
    if (!prev || prev.address !== p.address || prev.port !== p.port) ev.emit('peers', listPeers());
  }

  function listPeers() {
    const out = [...peers.values()].filter((p) => p.transports.includes('localsend')).map((p) => {
      const t = [...peers.values()].find((x) => x.source === 'tailscale' && x.address === p.address);
      return t ? { ...p, tailscaleName: t.alias, transports: ['localsend', 'taildrop'] } : { ...p };
    });
    for (const p of peers.values()) {
      if (p.source === 'tailscale' && !out.some((x) => x.address === p.address)) out.push({ ...p });
    }
    return out.sort((a, b) => a.alias.localeCompare(b.alias));
  }

  async function refreshTailscale() {
    if (!o.tailscale) return null;
    let st;
    try { st = await ts.getStatus(tsOpts()); } catch { return null; } // Tailscale not installed or off: just no tailscale peers
    for (const [k, v] of [...peers]) if (v.source === 'tailscale') peers.delete(k);
    if (!st.running) { ev.emit('peers', listPeers()); return st; }
    for (const p of st.peers) {
      peers.set(`ts:${p.name}`, { id: `ts:${p.name}`, alias: p.name, address: p.ip, port: null, protocol: 'https', deviceType: 'desktop', source: 'tailscale', transports: ['taildrop'], os: p.os, dnsName: p.dnsName, lastSeen: Date.now() });
    }
    // Upgrade tailscale peers that also run a LocalSend-compatible receiver (cheap, only own devices).
    if (o.probeTailscalePeers !== false) await Promise.all(st.peers.map(async (p) => {
      const found = await probe(p.ip, [...new Set([P.DEFAULT_PORT, port])], ownInfo(), identity);
      if (found) addPeer(found);
    }));
    ev.emit('peers', listPeers());
    return st;
  }

  async function start() {
    if (started) return status();
    const publicNames = o.allowPublicProfile ? new Set() : await iface.windowsPublicInterfaces({ exec: o.psExec });
    targets = o.bindAddresses
      ? o.bindAddresses.map((a) => ({ name: 'custom', address: a, kind: iface.classify(a) || 'private' }))
      : iface.listBindTargets({ publicNames, includeLoopback: o.includeLoopback });
    receiver = createReceiver({
      getInfo: ownInfo, identity, downloadsDir: dir, pin, isTrusted, markFile: o.markFile, allowInsecureHttp: o.allowInsecureHttp, maxFileSize: o.maxFileSize, maxTotalSize: o.maxTotalSize, maxFiles: o.maxFiles,
      promptTimeoutMs: o.promptTimeoutMs, sessionIdleMs: o.sessionIdleMs, useHttp: o.useHttp,
      onIncoming: o.onIncoming, onProgress: (p) => { if (o.onProgress) o.onProgress(p); ev.emit('progress', p); },
      onReceived: (r) => { if (o.onReceived) o.onReceived(r); ev.emit('received', r); },
      onPeerSeen: addPeer, onEvent: emitEvent,
    });
    try {
      port = await receiver.listen(targets.map((t) => t.address), o.port);
    } catch (e) {
      receiver.close(); receiver = null;
      throw Object.assign(new Error(e.code === 'EADDRINUSE' ? 'port_in_use' : e.message), { cause: e });
    }
    started = true;
    if (o.multicast) {
      discovery = createDiscovery({ getInfo: ownInfo, identity, targets, multicastAddress: o.multicastAddress, multicastPort: o.multicastPort, onPeer: addPeer, onError: (e) => ev.emit('warning', e) });
      await discovery.start();
      discovery.announce();
    }
    if (o.tailscale) refreshTailscale().catch(() => {});
    if (o.taildropPollMs > 0) { pollTimer = setInterval(() => checkTaildrop().catch(() => {}), o.taildropPollMs); pollTimer.unref(); }
    return status();
  }

  function status() {
    return { running: started, port, fingerprint: identity.fingerprint, addresses: targets.map((t) => ({ name: t.name, address: t.address, kind: t.kind })), downloadsDir: dir() };
  }

  function stop() {
    started = false;
    clearInterval(pollTimer); pollTimer = null;
    if (discovery) { discovery.stop(); discovery = null; }
    if (receiver) { receiver.close(); receiver = null; }
    peers.clear();
  }

  async function refreshPeers({ scan = false } = {}) {
    if (discovery) discovery.announce();
    await refreshTailscale();
    if (scan) await scanSubnets(targets, [P.DEFAULT_PORT], ownInfo(), addPeer, { identity });
    return listPeers();
  }

  // "Type an address": "192.168.1.20", "192.168.1.20:53317", "my-phone.tailnet.ts.net".
  async function addPeerByAddress(text) {
    const m = /^\s*([A-Za-z0-9._-]+)(?::(\d{1,5}))?\s*$/.exec(String(text));
    if (!m) throw new Error('bad_address');
    const ports = m[2] ? [Number(m[2])] : [P.DEFAULT_PORT];
    const found = await probe(m[1], ports, ownInfo(), identity);
    if (!found) throw new Error('not_found');
    addPeer(found);
    return listPeers().find((p) => p.address === found.address && p.port === found.port) || found;
  }

  async function send(files, peerOrId, { pin, signal, via } = {}) {
    const peer = typeof peerOrId === 'string' ? listPeers().find((p) => p.id === peerOrId) : peerOrId;
    if (!peer) throw new Error('unknown_peer');
    const useTaildrop = via === 'taildrop' || (!via && !peer.port && peer.transports.includes('taildrop'));
    if (useTaildrop) {
      const paths = files.map((f) => { if (typeof f !== 'string') throw new Error('taildrop_needs_paths'); return f; });
      await ts.taildropSend(paths, peer.tailscaleName || peer.alias, tsOpts());
      return { sessionId: null, sent: paths.map((p) => path.basename(p)), skipped: [], via: 'taildrop' };
    }
    const r = await client.sendFiles(files, peer, { myInfo: ownInfo(), identity, pin, signal, onProgress: (p) => { if (o.onProgress) o.onProgress(p); ev.emit('progress', p); }, alias: peer.alias });
    return { ...r, via: 'localsend' };
  }

  // Pull Taildrop files waiting for this device into a staging folder, then ask onIncoming per batch.
  async function checkTaildrop() {
    const staging = path.join(dir(), '.taildrop-staging');
    const names = await ts.taildropGet(staging, tsOpts());
    if (names.length === 0) return [];
    const files = names.map((n, i) => ({ id: String(i), name: sanitizeFileName(n), size: fs.statSync(path.join(staging, n)).size, type: 'application/octet-stream' }));
    let verdict = false;
    try { verdict = o.onIncoming ? await o.onIncoming({ sessionId: `taildrop-${Date.now()}`, from: { alias: 'Your Tailscale device', address: null, via: 'taildrop' }, files, totalSize: files.reduce((a, f) => a + f.size, 0) }) : false; } catch { verdict = false; }
    const ok = verdict === true ? files.map((f) => f.id) : Array.isArray(verdict) ? verdict : [];
    const saved = [];
    fs.mkdirSync(dir(), { recursive: true });
    names.forEach((n, i) => {
      const src = path.join(staging, n);
      if (ok.includes(String(i))) { const dest = uniquePath(dir(), n); fs.renameSync(src, dest); markReceived(dest); saved.push(dest); } else fs.unlinkSync(src);
    });
    if (saved.length) { const r = { sessionId: 'taildrop', from: 'Tailscale', files: saved }; if (o.onReceived) o.onReceived(r); ev.emit('received', r); }
    return saved;
  }

  return {
    start, stop, status, listPeers, refreshPeers, addPeerByAddress, send, checkTaildrop,
    get fingerprint() { return identity.fingerprint; },
    get pin() { return pin; }, // show this to the owner; unknown devices must type it
    newPin() { if (pin !== null) pin = newPin(); return pin; },
    trust(fp) { trustedFps.add(String(fp).toLowerCase()); }, // own paired device: may skip the PIN
    on: (n, f) => { ev.on(n, f); return () => ev.off(n, f); },
  };
}

module.exports = { createNearby, defaultDownloads, protocol: P, sanitizeFileName };
