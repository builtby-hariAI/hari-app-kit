<!-- Built by Hari - MIT License -->
# Device sync protocol over Tailscale (spec 1)

Protocol string: `hariai-sync/1`. Fixture: `fixtures/sync-handshake.json` (fixed test keys, every intermediate value). Prototype: `services/sync`. Node uses `node:crypto`; Apple uses CryptoKit and Network.framework. No other libraries.

## 1. Transport

- **Off by default.** Turning on "Devices" in Settings is the only thing that opens a listener beyond 127.0.0.1.
- Raw TCP on port **47821**. The listener binds **only** to this device's Tailscale IPv4 address (`100.64.0.0/10`), found with `tailscale ip -4` or `tailscale status --json`. Never `0.0.0.0`. If Tailscale is not running, the listener does not start and Settings says why. No silent fallback.
- Connections from addresses outside `100.64.0.0/10` are dropped.
- Finding devices: read the peer list from `tailscale status --json` (online peers of the same Tailscale user) and probe port 47821, or the user types a device name.
- **LAN mode** (friends without Tailscale) is a separate switch, off by default: bind to the private home-network address only (RFC 1918), find devices with a UDP beacon (Bonjour on Apple), same pairing and encryption. Windows firewall rule for Private networks only. The prototype's `transport: 'lan'` binds all interfaces; **spec addition:** change it to the private address only.
- At most 8 connections at once. A bad or unauthenticated peer is dropped without an answer.
- Being on the same tailnet is **not** trust. Pairing is always required.

## 2. Framing

Every message is one frame: **4-byte big-endian length N, then N bytes.** `N` is at most `4 194 304` (4 MiB); a larger length closes the connection.

- Handshake frames: the payload is UTF-8 JSON.
- After the handshake: the payload is an AEAD frame (section 4).
- Receive timeouts: 10 s for handshake steps, 30 s for sync steps, 120 s for the human pairing step.

Fixture check: payload `68690a` becomes frame `0000000368690a`.

## 3. Primitives

| Name | Definition |
|---|---|
| X25519 | key agreement; public keys are the 32 raw bytes. A shared secret of all zeros is refused |
| HKDF | HKDF-SHA256 (RFC 5869), `hkdf(ikm, salt, info, len)`; an empty salt means HashLen zero bytes |
| HMAC | HMAC-SHA256 |
| sha256 | SHA-256 over the concatenation of its arguments |
| `sessionKeys(secret, salt, info)` | HKDF of 64 bytes: first 32 = **i2r** key (initiator to responder), last 32 = **r2i** key |
| SAS | `uint32_be(sha256("hariai-sas" ‖ T)[0..4]) mod 1000000`, left-padded to 6 digits, where `T` is the transcript |

Binary fields in JSON are standard base64 (with padding).

## 4. Encrypted channel

After either handshake both sides share two keys. Each frame is `ciphertext ‖ tag(16)` from **ChaCha20-Poly1305**:

- Key: the i2r key for frames the initiator sends, r2i for frames the responder sends.
- Nonce (12 bytes): 4 zero bytes then the **64-bit big-endian counter** of frames already sent in that direction (starting at 0). The nonce is not sent; each side counts.
- AAD: the ASCII bytes of `hariai-sync/1`.
- Plaintext: UTF-8 JSON of one message.

A tampered, replayed, dropped or re-ordered frame fails the tag, and the receiver closes the connection. Frames shorter than 17 bytes are refused.

## 5. Pairing (once per pair of devices)

Goal: both people see the same 6-digit code, so nobody in the middle can have changed the keys. The responder is the device **showing** the code (it opened a pairing window); the initiator is the device where the user **types** it.

```
Initiator                                          Responder (pairing window open)
  eph_i, n_i(16 random bytes)
  c = sha256(eph_i ‖ n_i)
  {"t":"pair-commit","c":b64(c)}            ->
                                            <-     eph_r, n_r(16)
                                                   {"t":"pair-r","eph":b64(eph_r),"n":b64(n_r)}
  {"t":"pair-i","eph":b64(eph_i),"n":b64(n_i)} ->
                                                   check sha256(eph_i ‖ n_i) == c
  T = eph_i ‖ n_i ‖ eph_r ‖ n_r
  secret = X25519(eph_i, eph_r)
  keys = sessionKeys(secret, "", "pair" ‖ T)           (same on both sides)
  sas = SAS(T)                                         responder shows sas
  user types sas; must equal, else abort
  sealed(i2r): {"t":"pair-ok","id":idI,"name":nameI} ->
                                                   user approves on this device too
                                            <-     sealed(r2i): {"t":"pair-ok","id":idR,"name":nameR}
  pairKey = HKDF(secret, salt = T, info = "hariai-pairkey", 32)    both store pairKey for the peer
```

- The **commitment** (`c`) is sent before the responder's key. It stops an attacker from trying many keys until the code matches.
- A man-in-the-middle ends with different keys on each side, so the two codes differ. Chance to guess: 1 in 1 000 000.
- **One attempt per pairing window.** The window closes after one try or after 2 minutes.
- A device id is 16 random bytes as 32 lower-case hex characters. A device name is at most 40 characters of `[\w .-]`.
- Storage: pair keys never sync and never log. Windows: owner-only file. Apple: Keychain. **Unpair** deletes that peer's key and sync state on the device where it is done; the other side's next session fails authentication and it shows "unpaired". `forgetAll` wipes this device's identity and all peers.

## 6. Session handshake (every sync or request)

Mutual authentication with the stored `pairKey`, fresh ephemeral keys each time (forward secrecy):

```
Initiator                                          Responder
  eph_i, n_i(16)
  {"t":"hello","id":idI,"eph":b64,"n":b64}  ->     look up idI; unknown: drop
                                            <-     eph_r, n_r(16)
  T = idI(16 raw bytes) ‖ eph_i ‖ n_i ‖ eph_r ‖ n_r
                                                   {"t":"hello-r","eph":b64,"n":b64,"mac":b64(HMAC(pairKey,"R" ‖ T))}
  verify mac_R
  {"t":"auth","mac":b64(HMAC(pairKey,"I" ‖ T))} ->  verify mac_I
  secret = X25519(eph_i, eph_r)
  keys = sessionKeys(secret, pairKey, "sync" ‖ T)
```

Both MACs are compared in constant time. From here on, frames are encrypted (section 4). The **first encrypted message from the initiator** picks the conversation:

| First message | Conversation |
|---|---|
| `offer` | Sync (section 7) |
| `caps` | Capability query ([device-roles.md](device-roles.md)). **Spec addition**, see [additions.md](additions.md) |
| `brain-req` | Home brain ([home-brain.md](home-brain.md)). **Spec addition**, see [additions.md](additions.md) |
| `wipe`, `unpair` | Hub control of a satellite ([additions.md](additions.md)). **Spec addition (proposal)** |

Anything else: close.

## 7. What is synced

Message shapes are in [messages.schema.json](messages.schema.json). Binary file data is base64.

```
I -> R  offer  {memory, manifest, settings}
R -> I  reply  {memory(merged), manifest, settings, want[]}
I -> R  want   {paths[]}
I -> R  file* then end           (files R asked for)
R -> I  file* then end           (files I asked for)
```

Only these things travel: `memory.md`, the notes folder, allowlisted settings, and **the personality profile only if the owner opted in** (see below). **Never**: `actions.log`, logs, tokens, pair keys, model files, history. There is no code path that reads them.

**One persona rule (every spec file says the same):** the personality profile does **not** sync by default. It leaves the device only when `personality.meta.json` has `"sync": true` on the sending device (the owner ticked "sync this profile"; Hari did). Only the JSON value `true` counts; absent, `false` or any other value means no. Then the profile travels as the optional `persona` string field of `offer` and `reply` (the file's UTF-8 text, at most 256 KiB), and a receiver stores it only if its own `sync` flag is also true, replacing its copy when the sender's `updated` date is newer (ties: the larger text by UTF-8 bytes). Details and fixture: [persona.md](persona.md), `persona.json` `sync_rule`. The home brain never needs the profile to leave the hub (`use_persona`).

Limits: memory at most 1 MiB **measured in UTF-8 bytes** (the schema's `maxLength: 1048576` counts code points and is only an upper bound: a sender checks bytes, so a worst-case message stays under the 4 MiB frame cap), at most 5000 wanted paths, a note at most 2 MiB. A sender whose `offer`/`reply` would not fit one frame must send less (for example a smaller manifest) rather than exceed 4 MiB.

### Memory

Merge as in [memory-and-actions.md](memory-and-actions.md#merging-two-files-sync-import). The responder merges, writes (keeping a `.bak`), and replies with the merged text; the initiator merges that with its own copy and writes. Both end byte-identical.

### Notes

Manifest: `{ "<path>": { "h": sha256 hex of content, "m": mtime ms, "s": size } }`. Receivers validate every path, hash shape and size; they never trust the peer's manifest.

Each side keeps `base[peer]`: `{path: hash}` from the last good sync. A side **wants** a path when:

| Situation | Want? |
|---|---|
| Missing here | yes |
| Same hash | no |
| `base == local hash` (only the peer changed it) | yes |
| `base == remote hash` (only we changed it) | no, the peer will fetch |
| Anything else (both changed) | yes, conflict |

Applying a received file: check size and that sha256 equals the manifest hash, else reject. If we did not change it since `base`, write atomically (temp file then rename) and set mtime. On conflict, the winner is the newer `m`, ties by larger hash; the **loser is kept** as `<name> (conflict <deviceName> <YYYY-MM-DD HHmm> UTC).<ext>` (`<name>` is the path without its extension, the extension keeps its case). It is built only from facts both devices know, so both create the **same file name** and converge:
- `<deviceName>` = the name of the device the **losing** version came from (names are exchanged at pairing), each code point outside `[A-Za-z0-9_-]` replaced by one `_`, then cut to 30 characters;
- the time = the **losing version's** `m` (mtime in the manifest), in **UTC**, as `YYYY-MM-DD HHmm` (24 hour, no seconds), followed by the literal ` UTC`. Never "now", never local time.

Example: `Ideas/trip (conflict Test_Laptop 2025-11-30 1400 UTC).md`. Fixture: `notes-plan.json` `conflict_name`. Deletes are not propagated yet (no tombstones): a note deleted on one device comes back from the other until it is deleted on both.

### Settings

Per-key last-writer-wins: `{ key: { value, updatedAt } }` with `updatedAt` in ms. **Tie-break:** when `updatedAt` is equal and the values differ, the value whose **canonical JSON** is larger (UTF-8 byte comparison, see memory-and-actions.md) wins, on both sides, so devices always converge. Canonical JSON = JSON text with object keys sorted, no whitespace, strings escaped as JSON.stringify does, integers without exponent. Only keys on the allowlist (default `theme, accent, showBuiltByHari, locale, launchPad`) travel, and a key matching `token|secret|password|key|log|model|path|dir|auth` (case-insensitive) is refused even if allowlisted.

## 8. Errors

Any failure closes the connection; nothing is half-applied beyond what the steps above say. The UI shows plain words ("Could not reach Mac", "Not paired any more", "Tailscale is off"), never a code.

## 9. Test it

`node --test spec/test/spec.test.js` rebuilds every value in `sync-handshake.json` from the fixed test keys: commit, transcript, shared secret, keys, SAS `731591`, pair key, both MACs, and sealed frames, then proves tampering, replay and wrong-direction frames fail. The Swift package must pass the same file.
