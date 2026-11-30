// Built by Hari - MIT License
// Nearby share UI: a drag-and-drop send page and an incoming-file card. Plain DOM, no dependencies.
// Styling comes from the Hari Signature tokens (see ui/demo.html); only .nb-* classes are added here.
//
//   const ui = mountNearby(rootEl, backend);
//   createNearby({ onIncoming: (offer) => ui.promptIncoming(offer), onProgress: ui.onProgress });
//
// `backend` needs: listPeers(), refreshPeers(), addPeerByAddress(text), send(files, peer), on('peers'|'progress', fn).
// In Electron, map dropped File objects to paths in the preload (webUtils.getPathForFile) before send().

const fmt = (n) => (n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : n < 1073741824 ? `${(n / 1048576).toFixed(1)} MB` : `${(n / 1073741824).toFixed(2)} GB`);
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const ICON = { mobile: 'Phone', desktop: 'Computer', web: 'Browser', headless: 'Device', server: 'Server' };

export const NEARBY_CSS = `
.nb-drop{border:2px dashed var(--bd-strong,var(--bd));border-radius:var(--r);padding:28px;text-align:center;color:var(--mu);transition:border-color .15s,background .15s}
.nb-drop.over{border-color:var(--a);background:color-mix(in srgb,var(--a) 10%,var(--sf));color:var(--tx)}
.nb-peers{display:grid;grid-template-columns:repeat(auto-fill,minmax(190px,1fr));gap:var(--gap)}
.nb-peer{text-align:left;cursor:pointer;color:var(--tx);font:inherit}
.nb-peer:hover{border-color:var(--a)}
.nb-peer:focus-visible{border-color:var(--a);outline:2px solid var(--a);outline-offset:2px}
.nb-peer small{color:var(--mu)}
.nb-tag{font-size:11px;border:1px solid var(--bd);border-radius:6px;padding:1px 6px;color:var(--mu);width:fit-content}
.nb-bar{height:6px;border-radius:3px;background:var(--sf2);overflow:hidden}
.nb-bar>i{display:block;height:100%;width:0;background:var(--a);transition:width .12s}
.nb-row{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.nb-in{flex:1;min-width:160px;background:var(--sf);color:var(--tx);border:1px solid var(--bd-strong,var(--bd));border-radius:var(--br);padding:7px 10px;font:13px var(--font)}
.nb-files{margin:4px 0;padding:0;list-style:none;font-variant-numeric:tabular-nums}
.nb-files li{display:flex;justify-content:space-between;gap:12px;padding:2px 0}
.nb-msg{min-height:1.4em;font-size:12px;color:var(--mu)}
.nb-msg.err{color:var(--dn)} .nb-msg.ok{color:var(--up)}
.nb-in:focus-visible,.nb-drop:focus-visible{outline:2px solid var(--a);outline-offset:2px}
@media (prefers-reduced-motion:reduce){.nb-drop,.nb-bar>i{transition:none}}
.nb-incoming{border-color:var(--a);box-shadow:0 0 var(--glow) color-mix(in srgb,var(--a) 45%,transparent)}
`;

export function mountNearby(root, backend, { title = 'Nearby share' } = {}) {
  let peers = []; let chosen = null; let staged = [];
  root.replaceChildren();
  const style = el('style', null, NEARBY_CSS); root.append(style);
  const wrap = el('div', 'app'); root.append(wrap);

  const head = el('div', 'top');
  const hl = el('div'); hl.append(el('h1', 'ttl', title), el('p', 'sub', 'Send files to your devices and to people on the same Wi-Fi'));
  const refresh = el('button', 'btn2', 'Refresh'); refresh.type = 'button';
  head.append(hl, refresh);

  const drop = el('div', 'nb-drop card'); drop.tabIndex = 0; drop.setAttribute('role', 'button'); drop.setAttribute('aria-label', 'Choose files to send. You can also drop files here.');
  drop.append(el('b', null, 'Drop files here'), el('span', null, 'or click to choose. Then pick a device below.'));
  const picker = el('input'); picker.type = 'file'; picker.multiple = true; picker.hidden = true;
  const stagedList = el('ul', 'nb-files');

  const peerBox = el('div', 'nb-peers');
  const addRow = el('div', 'nb-row');
  const addr = el('input', 'nb-in'); addr.placeholder = 'Type an address, e.g. 192.168.1.20 or my-phone:53317'; addr.setAttribute('aria-label', 'Device address');
  const addBtn = el('button', 'btn2', 'Add'); addBtn.type = 'button';
  addRow.append(addr, addBtn);
  const pinRow = el('div', 'nb-row'); pinRow.hidden = true;
  const pinIn = el('input', 'nb-in'); pinIn.type = 'password'; pinIn.inputMode = 'numeric'; pinIn.autocomplete = 'off'; pinIn.setAttribute('aria-label', 'PIN of the other device'); pinIn.placeholder = 'PIN';
  const pinBtn = el('button', 'btn', 'Send with PIN'); pinBtn.type = 'button';
  pinRow.append(pinIn, pinBtn);
  const msg = el('div', 'nb-msg'); msg.setAttribute('role', 'status');
  const progress = el('div', 'nb-bar'); const bar = el('i'); progress.append(bar); progress.hidden = true;
  progress.setAttribute('role', 'progressbar'); progress.setAttribute('aria-label', 'Transfer progress'); progress.setAttribute('aria-valuemin', '0'); progress.setAttribute('aria-valuemax', '100'); progress.setAttribute('aria-valuenow', '0');
  const inbox = el('div'); inbox.style.display = 'contents';
  wrap.append(head, inbox, drop, picker, stagedList, peerBox, addRow, pinRow, progress, msg);

  const say = (t, kind) => { msg.textContent = t; msg.className = `nb-msg ${kind || ''}`; };

  function renderStaged() {
    stagedList.replaceChildren(...staged.map((f) => { const li = el('li'); li.append(el('span', null, f.name), el('span', null, fmt(f.size))); return li; }));
  }
  function renderPeers() {
    peerBox.replaceChildren(...(peers.length ? peers.map((p) => {
      const b = el('button', 'card nb-peer'); b.type = 'button';
      b.append(el('b', null, p.alias), el('small', null, `${ICON[p.deviceType] || 'Device'}${p.deviceModel ? ' · ' + p.deviceModel : ''}`));
      const tags = el('div', 'nb-row'); for (const t of p.transports || []) tags.append(el('span', 'nb-tag', t === 'taildrop' ? 'Your devices (Tailscale)' : 'Nearby on this Wi-Fi'));
      b.append(tags);
      b.addEventListener('click', () => sendTo(p));
      return b;
    }) : [el('p', 'sub', 'No devices yet. Open HariAI on the other device, or type its address.')]));
  }
  async function sendTo(peer, pin) {
    chosen = peer; pinRow.hidden = true;
    if (!staged.length) return say('Drop or choose files first.', 'err');
    say(`Waiting for ${peer.alias} to accept...`);
    try {
      const r = await backend.send(staged, peer, pin ? { pin } : undefined);
      say(`Sent ${r.sent.length} file(s) to ${peer.alias}.`, 'ok'); staged = []; renderStaged(); pinIn.value = '';
    } catch (e) {
      if (e.code === 'pin_required_or_invalid') { pinRow.hidden = false; pinIn.focus(); return say(`${peer.alias} needs a PIN. Ask the owner of that device for it, then type it above.`, 'err'); }
      say({ rejected: `${peer.alias} declined.`, busy: `${peer.alias} is busy. Try again in a minute.` }[e.code] || 'Could not send. Check that the other device is on and nearby, then try again.', 'err');
    } finally { progress.hidden = true; }
  }
  pinBtn.addEventListener('click', () => { if (chosen && pinIn.value) sendTo(chosen, pinIn.value); });
  pinIn.addEventListener('keydown', (e) => { if (e.key === 'Enter') pinBtn.click(); });
  function stage(list) { staged = staged.concat([...list]); renderStaged(); say(chosen ? '' : 'Now pick a device.'); }

  drop.addEventListener('click', () => picker.click());
  drop.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); picker.click(); } });
  picker.addEventListener('change', () => { stage(picker.files); picker.value = ''; });
  for (const t of ['dragenter', 'dragover']) drop.addEventListener(t, (e) => { e.preventDefault(); drop.classList.add('over'); });
  for (const t of ['dragleave', 'drop']) drop.addEventListener(t, (e) => { e.preventDefault(); drop.classList.remove('over'); });
  drop.addEventListener('drop', (e) => stage(e.dataTransfer.files));
  refresh.addEventListener('click', async () => { say('Looking...'); try { peers = await backend.refreshPeers(); renderPeers(); say(''); } catch { say('Could not look for devices. Check your Wi-Fi and try again.', 'err'); } });
  addBtn.addEventListener('click', async () => {
    try { await backend.addPeerByAddress(addr.value); addr.value = ''; peers = backend.listPeers(); renderPeers(); say('Device added.', 'ok'); } catch (e) { say(e.message === 'not_found' ? 'Nothing answered at that address.' : 'That does not look like an address.', 'err'); }
  });
  backend.on('peers', (l) => { peers = l; renderPeers(); });
  peers = backend.listPeers(); renderPeers();

  return {
    // Use as createNearby({ onIncoming: ui.promptIncoming }). Resolves true / false / array of accepted file ids.
    promptIncoming(offer) {
      return new Promise((resolve) => {
        const card = el('div', 'card nb-incoming'); card.setAttribute('role', 'alertdialog'); card.setAttribute('aria-modal', 'false');
        const prev = document.activeElement; const tid = 'nb-in-title-' + Math.random().toString(36).slice(2, 8); card.setAttribute('aria-labelledby', tid);
        const title = el('b', null, `${offer.from.alias} wants to send you ${offer.files.length} file${offer.files.length === 1 ? '' : 's'} (${fmt(offer.totalSize)})`); title.id = tid; card.append(title);
        const ul = el('ul', 'nb-files'); const boxes = [];
        for (const f of offer.files) {
          const li = el('li'); const lab = el('label', 'nb-row'); const cb = el('input'); cb.type = 'checkbox'; cb.checked = true; boxes.push([f.id, cb]);
          lab.append(cb, el('span', null, f.name)); li.append(lab, el('span', null, fmt(f.size))); ul.append(li);
        }
        const row = el('div', 'nb-row'); const yes = el('button', 'btn', 'Accept'); const no = el('button', 'btn2', 'Decline'); yes.type = no.type = 'button';
        const done = (v) => { card.remove(); if (prev && prev.isConnected && prev.focus) prev.focus(); else drop.focus(); resolve(v); };
        yes.addEventListener('click', () => { const ids = boxes.filter(([, c]) => c.checked).map(([id]) => id); done(ids.length === boxes.length ? true : ids); });
        no.addEventListener('click', () => done(false));
        row.append(yes, no); card.append(ul, row); inbox.append(card); yes.focus();
      });
    },
    onProgress(p) { progress.hidden = false; const pct = p.total ? Math.round((p.bytes / p.total) * 100) : 100; bar.style.width = `${pct}%`; progress.setAttribute('aria-valuenow', String(pct)); say(`${p.direction === 'send' ? 'Sending' : 'Receiving'} ${p.fileName} (${fmt(p.bytes)} of ${fmt(p.total)})`); if (p.done) say(p.direction === 'send' ? `Sent ${p.fileName}.` : `Received ${p.fileName}. Saved to Downloads\\Nearby.`, 'ok'); },
  };
}
