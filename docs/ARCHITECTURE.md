<!-- Built by Hari - MIT License -->
# Architecture

How the kit is layered, and how data moves between apps and devices. This page summarises; the rules live in [DESIGN.md](DESIGN.md) and [spec/](../spec/README.md). If they disagree, the spec wins.

## 1. Layers

```mermaid
flowchart TD
  spec["spec/ (written formats, JSON schemas, fixtures)"]
  ref["spec/test/ref.js (reference rules)"]
  pkgs["packages/ (Node building blocks)"]
  tpl["template/ (Electron starter)"]
  winapps["Windows apps (Electron + Node)"]
  appleapps["Apple apps (native Swift)"]

  spec --> ref
  spec -->|"Node tests must pass the fixtures"| pkgs
  spec -->|"Swift tests must pass the same fixtures"| appleapps
  pkgs -->|"vendored by tag"| winapps
  pkgs --> tpl
  tpl -->|"copy to start a new app"| winapps
```

| Layer | What it holds | Rule |
|---|---|---|
| `spec/` | Formats and protocols, [messages.schema.json](../spec/messages.schema.json), [tools.json](../spec/tools.json), golden fixtures | Single written source. A change is its own commit, with its fixtures |
| `packages/` | Node code: updater, builder config, local API, UI, nearby, face, brand | Node built-ins where possible; no network unless the feature needs it |
| `template/` | Electron starter that uses the packages | Copied, not depended on |
| Apps | PC Manager and HariAI | Windows: Electron + Node. Apple: native Swift. They share formats, not code |

Apps do not install the kit over the network. They copy a tagged version into `vendor/hari-app-kit/` with `scripts/vendor-into.ps1`, which records the commit in `KIT-VERSION.json` ([USING-THE-KIT.md](USING-THE-KIT.md)).

## 2. How apps and devices connect

```mermaid
flowchart LR
  pcm["PC Manager"]
  hub["HariAI hub"]
  sat["HariAI satellite"]
  phone["Phone web page"]
  napp["App using packages/nearby"]
  peer["Nearby peer (LocalSend v2)"]

  pcm -->|"local API 127.0.0.1, bearer token"| hub
  hub <-->|"sync over Tailscale, TCP 47821, paired and encrypted"| sat
  sat -->|"home brain request (sync session, spec addition)"| hub
  phone -->|"home brain HTTP 47822, paired token"| hub
  napp <-->|"nearby share HTTPS 53317, mutual TLS"| peer
```

The spec does not say which apps embed `packages/nearby`, so it is drawn on its own.

| Link | Spec | Binds to | Trust |
|---|---|---|---|
| Local API (same machine) | [local-api.md](../spec/local-api.md) | `127.0.0.1`, random port | Bearer token in an owner-only file; Host checked; any Origin refused |
| Device sync | [sync-protocol.md](../spec/sync-protocol.md) | Tailscale IPv4 only, TCP 47821; LAN mode optional, off by default | 6-digit pairing code, then X25519 + HKDF-SHA256 + ChaCha20-Poly1305 |
| Home brain over HTTP | [home-brain.md](../spec/home-brain.md) | Tailscale IP (plus private LAN IP in LAN mode), default port 47822 | 6-digit pairing, bearer token; host stores only its SHA-256 |
| Nearby share | [nearby.md](../spec/nearby.md) | Private and Tailscale addresses, never `0.0.0.0`; port 53317 | Self-signed certificates, mutual TLS, PIN by default, accept prompt each time |

### Device roles

From [device-roles.md](../spec/device-roles.md):

- **solo**: the only device, its own hub.
- **hub**: holds `memory.md`, notes, the personality profile, history and `actions.log`, and serves the home brain.
- **satellite**: a paired device that joins a hub and caches only what it needs.

The personality profile, history and `actions.log` stay on the hub and never sync. A satellite that needs the persona asks the hub with `use_persona: true`; the text stays on the hub.

A missing part (no model, no Tailscale, no voice, Game Mode on) shows an "add this" card, never an error.

### Game Mode

PC Manager owns Game Mode and reports it at `GET /v1/game_mode`. HariAI checks it before it loads a model, answers a home brain request, or downloads or installs an update. Without PC Manager, HariAI uses its own full-screen-game check.

### What travels during sync

| Travels | Never travels |
|---|---|
| `memory.md` (merged fact by fact, both sides end byte-identical) | `actions.log`, logs, history |
| Notes folder (per file; the loser of a conflict is kept as a conflict copy) | Tokens, pair keys |
| Allowlisted settings (`theme, accent, showBuiltByHari, locale, launchPad`) | Model files |
| Home brain requests and streamed answers | The personality profile |

Limits: memory at most 1 MiB, a note at most 2 MiB, at most 5000 wanted paths. Deletes do not propagate yet (no tombstones).

## 3. Sync handshake

Every sync or home brain request starts with this session handshake ([sync-protocol.md](../spec/sync-protocol.md) section 6). It needs a `pairKey` that the two devices agreed once during pairing (section 5, where both people compare the same 6-digit code).

```mermaid
sequenceDiagram
  participant I as Initiator
  participant R as Responder
  Note over I,R: Both already share pairKey from pairing
  I->>R: hello (device id, ephemeral key eph_i, nonce n_i)
  Note over R: Unknown device id, drop silently
  R->>I: hello-r (eph_r, n_r, MAC_R = HMAC of R and transcript)
  Note over I: Verify MAC_R in constant time
  I->>R: auth (MAC_I = HMAC of I and transcript)
  Note over R: Verify MAC_I in constant time
  Note over I,R: secret = X25519, keys = HKDF(secret, pairKey, sync and transcript)
  I->>R: first encrypted frame: offer, caps or brain-req
  R->>I: encrypted reply (ChaCha20-Poly1305, counter nonce)
```

- **Transcript** `T` = initiator id (16 bytes) + `eph_i` + `n_i` + `eph_r` + `n_r`.
- **Frames**: 4-byte big-endian length, then the payload, at most 4 MiB. Handshake payloads are JSON; after it, each frame is ciphertext plus a 16-byte tag.
- **Keys**: 64 bytes of HKDF output, the first 32 for initiator-to-responder frames, the last 32 for the other direction.
- **Nonce**: 4 zero bytes, then a 64-bit counter of frames already sent in that direction. It is not sent; each side counts. A tampered, replayed, dropped or re-ordered frame fails the tag and closes the connection.
- **First message** picks the conversation: `offer` = sync, `caps` = capability query, `brain-req` = home brain. `caps` and `brain-req` over this session are spec additions with no code yet ([STATUS.md](STATUS.md)).

After `offer`, the sync runs:

| Step | Message |
|---|---|
| 1 | I to R: `offer` with memory, notes manifest, settings |
| 2 | R to I: `reply` with merged memory, manifest, settings, `want[]` |
| 3 | I to R: `want` with the paths I needs |
| 4 | Both: `file` frames, then `end` |

The fixture `spec/fixtures/sync-handshake.json` holds every intermediate value from fixed **test** keys (SAS `731591`). `node --test spec/test/spec.test.js` rebuilds them and proves tamper, replay and wrong-direction frames fail.

## 4. Updates

```text
release.ps1 -> sign-update.js signs latest*.yml / beta*.yml with the Ed25519 private key
app (packages/updater) -> fetches manifest + .sig -> verifies with the embedded public key
                       -> checks version is newer and checksums match -> only then downloads
```

Details: [UPDATE-SIGNING.md](UPDATE-SIGNING.md). macOS native apps use Sparkle 2 with its own EdDSA key ([DESIGN.md](DESIGN.md) section 8).
