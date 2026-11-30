// Built by Hari - MIT License
'use strict';
// Shared scenario set-ups.
const { pairViaCode, freePort } = require('./harness');

// Mac hub + PC (connected) [+ laptop], sync services started on loopback, all paired to the hub.
async function pairedTrio(ctx, { laptop = false, hubPort, extensions = true, allowlist, hubProvider = false, pcProvider = false, pcLink = false } = {}) {
  const mac = await ctx.device('mac-hub', 'mac');
  const pc = await ctx.device('pc', 'pc');
  const lap = laptop ? await ctx.device('laptop', 'pc') : null;
  const port = hubPort || await freePort();
  await mac.rpc('syncInit', { port, extensions, role: 'hub', allowlist, provider: hubProvider ? { name: 'mac-sync-mock', delayMs: 60 } : undefined });
  const { port: macPort } = await mac.rpc('syncStart');
  const members = [pc, lap].filter(Boolean);
  for (const d of members) await d.rpc('syncInit', { extensions, allowlist, provider: pcProvider ? { name: d.name + '-sync-mock', delayMs: 20 } : undefined, useLink: pcLink });
  const macId = await mac.rpc('selfId');
  const ids = { mac: macId };
  for (const d of members) {
    const r = await pairViaCode(mac, d, { hubPort: macPort });
    ctx.check(`${d.name} paired with the hub using the 6-digit code`, r.ok, r.error);
    ids[d.name] = r.peer && r.peer.id ? await d.rpc('selfId') : null;
  }
  return { mac, pc, laptop: lap, macPort, macId, ids };
}

module.exports = { pairedTrio };
