<!-- Built by Hari - MIT License -->
# Nearby share (spec)

AirDrop-style file sending for apps Built by Hari. Package: `packages/nearby/`. Node built-ins only.

## Source and license of the protocol

- Protocol: **LocalSend protocol v2.x** (spec text read: v2.2), repository `github.com/localsend/protocol`.
- License check (30 Nov 2026): the repository has **no LICENSE file** and GitHub reports `license: null`. So no reuse grant exists for its text. We therefore copied **no text and no app code**: only the wire format (URLs, JSON field names, status codes), which is a functional interface needed to interoperate, was implemented, from scratch. The LocalSend *app* (Apache-2.0) was only used as a running peer in the manual interop test; none of its code is read, bundled or shipped.
- If the protocol repo later adds a license, record it here.

## Behaviour

| Area | Choice |
|---|---|
| Discovery | UDP multicast `224.0.0.167:53317` announce + listen; on an announce with `announce:true` reply by `POST /register` to the announcer (fallback: multicast reply `announce:false`). HTTP register probing for typed addresses, Tailscale peers, and an opt-in /24 scan. |
| Transport | HTTPS with a self-signed RSA-2048 certificate generated in-process (hand-written DER, no library, no openssl). Fingerprint = SHA-256(DER), lowercase hex. The sender verifies a peer's cert against its known fingerprint. The client also presents its certificate (current LocalSend apps require mutual TLS: without it the TLS handshake fails with "certificate required"). |
| Endpoints | `GET /info`, `POST /register`, `POST /prepare-upload` (optional `?pin=`), `POST /upload`, `POST /cancel` under `/api/localsend/v2`. The Download (browser) API is not implemented. |
| Protocol version | Announced as `2.0`; peers at 2.2 interoperate. |
| Accept prompt | `onIncoming(offer)` returns/resolves `true`, `false` or an array of accepted file ids. No hook, a throw, or no answer within `promptTimeoutMs` (60 s) means decline (403). Nothing is written before accept. |
| Limits | `maxFileSize` (4 GB), `maxTotalSize` (16 GB), `maxFiles` (500) -> 403. Upload bytes must equal the declared size (413 if more, 400 if fewer); sha256 mismatch -> 422. |
| Filenames | Basename only (folders flattened), control/reserved characters replaced, Windows device names prefixed, trailing dots/spaces removed, 180 chars max, never overwrites (`a (1).txt`). Always resolved inside the save folder. |
| Save folder | `downloadsDir` option, default `<home>\Downloads\Nearby`. In-flight data goes to hidden `.nearby-*.part` files in that folder. |
| Cancel/partials | `POST /cancel`, a dropped connection, a failed check or a session idle timeout (5 min) deletes the partial files and frees the session. One session at a time (409). Sender abort = `AbortSignal`. |
| PIN | Optional `pin`; constant-time compare; 5 failures from one address lock it for 60 s (429). |
| Listener lifetime | Starts only on `start()`, stops on `stop()`. No autostart, no service, no firewall rule created. Discovery and the Taildrop poll (off by default) stop with it. |

## Where it listens

- Binds each chosen address separately, **never `0.0.0.0` or `::`** (refused in code, tested).
- Chosen addresses: IPv4 private ranges (10/8, 172.16/12, 192.168/16, link-local) and Tailscale (100.64/10). Global addresses are never used. IPv6 is not used.
- **Windows:** interfaces whose network profile is **Public** (`Get-NetConnectionProfile`, category 0) are skipped, except the Tailscale interface. If the profile cannot be read the interface is kept. `allowPublicProfile: true` overrides (used only for the interop test on this PC, whose Ethernet and Wi-Fi are both marked Public). No firewall rule is created or changed by the package; Windows may show its own first-run prompt for Node/Electron: the app should tell the user to allow **Private** networks only.
- Multicast needs a LAN; over Tailscale there is no multicast, so peers there come from the tailnet list and are probed on the default port, or typed in.

## Tailscale and Taildrop

- Peers: `tailscale status --json`, own-user online devices only (same rule as the sync package).
- Send to your own device with no receiver app running: `tailscale file cp <files> <device>:` (device name checked against `[A-Za-z0-9._-]+`).
- Receive: `checkTaildrop()` runs `tailscale file get --conflict=rename <downloads>\.taildrop-staging`, then asks `onIncoming` once for the batch (accept = move into the save folder with safe names; decline = delete). Poll with `taildropPollMs` (default 0 = manual only).
- The device list merges LocalSend peers and Tailscale peers (same address = one entry with both transports) and `addPeerByAddress("host[:port]")` adds a typed one.

## API

```js
const { createNearby } = require('@hari/nearby');
const n = createNearby({
  name: 'My PC', downloadsDir, pin, port: 53317,
  onIncoming: (offer) => true | false | [fileIds],   // offer: { sessionId, from:{alias,address,...}, files:[{id,name,size,type}], totalSize }
  onProgress: (p) => {},                             // { direction, fileId, fileName, bytes, total, peer, done? }
  onReceived: ({ from, files }) => {},
});
await n.start();          // { port, fingerprint, addresses, downloadsDir }
n.listPeers(); await n.refreshPeers({ scan: false }); await n.addPeerByAddress('192.168.1.20');
await n.send(['C:\\a.txt', { name: 'x.txt', data: Buffer }], peer, { pin, signal });
n.on('peers' | 'progress' | 'received' | 'event', fn); n.stop();
```

`identityDir` persists the certificate (key file mode 0600) so the fingerprint stays stable; otherwise the identity is new each run. Certificate subject is a random `Nearby xxxxxxxx`: no personal data.

## UI

`packages/nearby/ui/`: `nearby-ui.js` (drag-and-drop send page, device cards, type-an-address, incoming-file card with per-file checkboxes), `fake-backend.js`, `demo.html`. Hari Signature tokens.

## Tested

`npm test` in `packages/nearby` (node:test, explicit files): message shapes, cert, filename sanitising, PIN, limits, cancel cleanup, two in-process HTTPS peers sending both ways, bind rules, Tailscale parsing/Taildrop. `scripts/interop.js` is the manual LocalSend check.
