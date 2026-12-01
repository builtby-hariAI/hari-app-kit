<!-- Built by Hari - MIT License -->
# Home brain: request and stream protocol (spec 1)

A paired device (usually a phone) asks the **hub's model** to answer, and gets the answer streamed back. Fixture: `fixtures/home-brain.json`. It has **two transports** that share the same rules: the **HTTP transport**, implemented in HariAI `win/services/brain` (feat/home-brain, used by the phone page and simple clients), and the **sync-session transport**, the same exchange inside the encrypted frames of the sync protocol, for paired Apple and Windows apps (**spec addition**, not implemented yet).

## Rules

1. **Paired devices only.** A home brain request rides on the authenticated, encrypted session of [sync-protocol.md](sync-protocol.md) section 6. An unpaired device cannot open a session, so it gets nothing.
2. **Only while HariAI is open** on the serving machine. HariAI never starts itself, so if it is closed nothing listens and the client sees a refused connection. The client shows the "open HariAI on your other device" card.
3. **Refused while Game Mode is on** (`game_mode` error), using PC Manager's `game_mode` or HariAI's own full-screen-game check.
4. The serving model unloads after idle as usual. A request may wait for the model to load.
5. **Text only.** The hub returns text. Tools run on the device that asked, under its own rules (Game Mode, undo, `actions.log`). The hub never executes a tool for a satellite.
6. One request at a time per peer (`busy` otherwise). Limits: whole request at most 1 MiB, at most 200 messages, `max_tokens` at most 32768.
7. The hub does not log prompts or answers.

## Hub endpoints as implemented by the Swift hub (spec, 30 Nov 2026)

Source: HariAI `feat/apple-home-hub` @ cf15864, `apple/Packages/HariAICore/Sources/HariAICore/HomeHub/` and `docs/handoff/home-hub.md`. `HubCore` has no sockets; `HubListener` (macOS) does the HTTP. It follows the HTTP transport below (same port 47822, limits, error names, order of checks as the Node server `win/services/brain`; 48 request/response vectors generated from the Node server must match) and adds the parts specified here. Fixture: `fixtures/home-hub.json`. The Node server should adopt the additions (especially commit-then-reveal pairing and the whois check) so one client works against both.

### Order of checks (every request)
1. **Source address.** Loopback, or an address the hub is bound to: served. A tailnet (`100.64.0.0/10`) peer: served (WireGuard already encrypts; `https_required` `421` only if the hub is configured to demand `tailscale serve` HTTPS). A private LAN address: served only in LAN mode. Anything else: the connection is **dropped without an answer**.
2. **Host header** against the allow-list (bound addresses, with and without port, plus the tailnet name) when one is set: `421 bad_host`. Path must start with `/api/`, else `404 not_found`.
3. **Refusals**: HariAI closed = `503 app_closed`; Game Mode on = `503 game_mode`. Game Mode does **not** refuse `/api/caps` or `/api/control/*`, so a phone can still see the state and end Game Mode. The pairing endpoints are also behind the app-open check.
4. `POST /api/pair/*` (commit-then-reveal, below) needs no token.
5. **Bearer token**: `Authorization: Bearer <token>`; missing or unknown = `401 not_paired`. Only the SHA-256 of each token is stored (`<dataDir>/brain/devices.json`, owner-only, `{"devices":{"<id>":{"id","name","hash","pairedAt","node"?}}}`); lookup compares hashes in constant time.
6. **Tailscale identity (whois).** For a request from a tailnet peer (not loopback, not the hub's own address) the hub runs `tailscale whois --json <ip>` and requires `Node.StableID` to equal the node the device **paired from**. Mismatch, no recorded node (a device paired before this existed must re-pair), or whois unable to answer: **`403 peer_mismatch`**. Loopback and the hub's own address skip the check (the `tailscale serve` path). A stolen token alone is therefore not enough.
7. Route.

### Routes

| Method + path | Auth | Body / query | Answer |
|---|---|---|---|
| `POST /api/pair/commit` | none | `{"c": base64 of 32 bytes}` | `200 {"sid","eph","n"}` (hex sid of 8 bytes; `eph` base64 of the hub's 32-byte X25519 public key; `n` base64 of 16 bytes). `403 pairing_closed` if no window is open, it expired, or one attempt was already used |
| `POST /api/pair/reveal` | none | `{"sid","eph","n"}` (base64 of the phone's key and 16-byte nonce) | `200 {"ok":true}` after the hub checked `sha256(eph_i ‖ n_i) == c`; `403 bad_code` on any mismatch (the session is dropped). The hub now shows the 6 digits |
| `POST /api/pair/confirm` | none | `{"sid","code","name"?}` | `200 {"id"}`; `403 bad_code`. The hub person must also type the digits the phone shows. Over the tailnet the hub records the peer's Tailscale node id; if whois cannot name the peer: `403 peer_mismatch` |
| `GET /api/status` | bearer | none | `{"ok":true,"device":"<name>","model":"<name>"|null}` |
| `GET /api/caps` | bearer | none | `caps-r` without `t`, plus `control` and `limits` (schema `hub-caps`) |
| `POST /api/chat` | bearer | as in the HTTP transport below | NDJSON stream |
| `GET /api/control/targets` | bearer | none | `{"targets":[{"id","name","kind":"hub"|"pc","online","apps":[...]}]}` |
| `GET /api/control/stats` | bearer | `?target=<id>` (default `hub`) | `{"target","stats":{...}}` (the target's `system_stats` object) |
| `GET /api/control/game_mode` | bearer | `?target=<id>` (default `hub`) | `{"target","active","since"?}` |
| `POST /api/control/game_mode` | bearer | `{"target"?: id (default hub), "active": boolean}` | `{"ok":true,"target","active"}` |
| `POST /api/control/open_app` | bearer | `{"target","app"}` | `{"ok":true,"target","app"}` |

`/api/pair` (plain 6-digit code, `{"code","name"}` returning `{"token","id"}`) exists **only** when the hub is configured with `legacyCodePairing` (used by the vector tests); the default hub answers `404 not_found`. New clients use commit-then-reveal.

### Commit-then-reveal pairing over HTTP (and how the token is made)

The same exchange as sync-protocol.md section 5 (`pair-commit`, `pair-r`, `pair-i`), carried by three POSTs. The hub person opens a pairing window (one attempt, 2 minutes; the session lives 2 minutes after the commit).

```
phone                                              hub (window open)
  eph_i, n_i(16)
  c = sha256(eph_i ‖ n_i)
  POST /api/pair/commit {c}                 ->     eph_r, n_r(16), sid       window closes (one attempt)
                                            <-     {sid, eph: eph_r, n: n_r}
  POST /api/pair/reveal {sid, eph_i, n_i}   ->     check sha256(eph_i ‖ n_i) == c
                                                   T = eph_i ‖ n_i ‖ eph_r ‖ n_r
                                                   secret = X25519(eph_r, eph_i)   (all-zero refused)
                                                   sas = SAS(T)  -> shown on the HUB screen
  phone computes the same T, secret, sas; shows sas on the PHONE
  the phone person types the hub's digits; the hub person types the phone's digits
  POST /api/pair/confirm {sid, code: <digits typed on the phone>, name}
                                                   both typed values must equal sas (constant time), else 403 bad_code
                                                   token = base64url(HKDF-SHA256(secret, salt = T, info = "hariai-pairkey", 32))
                                            <-     {id}            (the token is NOT sent)
```

- **The token is `base64url` (no padding) of the same `pairKey` the sync protocol derives** (`HKDF(secret, salt = T, info = "hariai-pairkey", 32)`). Both sides compute it; it never crosses the wire. The hub stores only its SHA-256 and the device id (16 hex), name (at most 40 characters of `[A-Za-z0-9_ .-]`, default `phone`) and node id.
- A man in the middle ends with different keys on each side, so the two sets of digits differ and one of the typed values fails. Because the commitment is sent first, keys cannot be ground until the digits match.
- Unpairing deletes the device record, which invalidates the token.
- Pairing attempts are rate limited (below). A `reveal` or `confirm` with an unknown or expired `sid` is `403 bad_code`.

### Rate limits and limits

Sliding window, 60 seconds, per paired device unless noted:

| What | Limit | Over the limit |
|---|---|---|
| `POST /api/chat` | 20 per device | `429 rate_limited` with `Retry-After` (whole seconds) |
| Streams at once | 2 (hub-wide) | `429 busy`, `Retry-After: 5` |
| `/api/control/*` | 30 per device | `429 rate_limited` with `Retry-After` |
| `/api/pair/*` | 10 per source address **and** 10 hub-wide (behind `tailscale serve` every phone shares one address) | `429 rate_limited` |

Body at most 64 KB (`413 too_large`), invalid JSON `400 bad_json`, headers at most 8 KB. Chat: 1 to 40 messages, roles `user`/`assistant`, the last one `user`, each `content` at most 8000 characters (the Swift hub counts UTF-16 units here, as the Node server does; the rest of this spec counts code points, so a client should stay under 4000 emoji), else `400 bad_messages`.

### Hub control

Swift (cf15864) and Node (`feat/win-hub-control` @ 5963843, `win/services/brain/control`) implement exactly these routes and shapes. Nothing else is promised: in particular there is **no `409 not_available`, no `503 unavailable` and no control scope that is off by default** (an earlier draft had them; they are **future** at most). A control answer when PC Manager is missing is `502 target_unreachable`. The only `503` is `app_closed` / `game_mode`. A host MAY provide an `allowControl` hook (Node) that answers `403 control_off` when the owner switched remote control off; the default is on, as in Swift. Both hubs append one `actions.log` line per `stats` (`system_stats`), `game_mode` (`target` is the word `on`/`off` for a change) and `open_app` (`target` is the app name; `result` `ok`, `error` or `denied`); `caps` and `targets` are not logged. The Windows hub lists only the target `hub` (any other `target` is `404 unknown_target`); the Swift hub also lists paired PCs.

Control is **not available to the model** (rule 5 above holds): only the paired phone's owner calls it. `target` is `hub` (the hub machine) or a paired PC's id; ids and app names are 1 to 40 ASCII characters of `[A-Za-z0-9_-]` (else `400 bad_request`). `open_app` starts only an app the target **lists in its own `apps`**: unknown target `404 unknown_target`, app not listed `403 app_not_allowed`. Host-level failures: unreachable target `502 target_unreachable`, not supported `501 unsupported`, refused by the target `403 refused`, anything else `500 server_error`.

### Capabilities over HTTP

`GET /api/caps` answers while Game Mode is on (then `brain.serving` is false and `game_mode` true) and still needs the app open. Shape (schema `hub-caps` in messages.schema.json):

```json
{"spec":1,"role":"hub","app_version":"0.1.0",
 "brain":{"serving":true,"models":["example-model"],"busy":false},
 "game_mode":false,"features":["brain"],
 "control":{"version":1,"endpoints":["targets","stats","game_mode","open_app"]},
 "limits":{"chat_per_minute":20,"max_messages":40,"max_text":8000}}
```

`brain.serving` = app open and Game Mode off and a model is known.

### Added error names

On top of the HTTP error names below: `https_required` (421), `peer_mismatch` (403), `pairing_closed` (403), `bad_request` (400), `unknown_target` (404), `target_unreachable` (502), `unsupported` (501), `refused` (403), `app_not_allowed` (403), and optionally `control_off` (403, Node only, only if the host has switched control off). `app_closed` and `game_mode` are `503`. Over a sync session `peer_mismatch` and the control names do not exist (the session is already authenticated).

## HTTP transport (implemented)

Source of truth: `win/services/brain/index.js` in HariAI. Fixture block: `http` in `fixtures/home-brain.json`.

- **Binding:** the Tailscale IP only (found with `tailscale status --json`), plus the private LAN IP only when "LAN mode" is on. Wildcard addresses (`0.0.0.0`, `::`) are refused. If Tailscale is not running the server does not start. Default port **47822**. Sources other than loopback, Tailscale or (LAN mode) private ranges are dropped. Loopback is allowed so `tailscale serve` can front it with HTTPS (browsers only allow the microphone on HTTPS).
- **Host header** is checked against an allow-list (Tailscale name and the bound addresses) when one is set: `421 bad_host`.
- **Pairing:** the host shows a **6-digit code** (`startPairing()`): valid 2 minutes, one use, burned after 5 wrong tries, 10 pair attempts per minute per address. `POST /api/pair` with `{"code":"123456","name":"phone"}` returns `{"token","id"}`. The token is 32 random bytes in base64url, shown once. The host stores only its SHA-256 hash (`<dataDir>/brain/devices.json`, owner-only) with the device name (at most 40 characters of `[\w .-]`). Wrong code: `403 bad_code`.
- **Auth:** every other call needs `Authorization: Bearer <token>`, else `401 not_paired`.
- `GET /api/status` returns `{"ok":true,"device":"phone","model":"example-model:8b"}` (`model` is `null` if unknown). This is the HTTP form of the capability query below.
- `POST /api/chat` with `{"messages":[{"role":"user","content":"hi"}]}` answers `200` as **NDJSON** (`application/x-ndjson`): zero or more `{"token":"Par"}` lines, then exactly one `{"done":true}` or `{"error":"<code>"}`. There is no system prompt, persona or model choice on this transport; the host decides.
- **Limits:** body at most 64 KB, 1 to 40 messages, each `content` a string of at most 8000 characters, roles `user` or `assistant`, the last one `user`; 20 chats per minute per device (`429 rate_limited` with `Retry-After`), 2 streams at once (`429 busy`).
- **Refusals** (checked before every call and again for every token of a stream): `503 app_closed` when HariAI is closed, `503 game_mode` while Game Mode is on. A stream cut by either sends `{"error":"game_mode"}` or `{"error":"app_closed"}` and stops. A model failure sends `{"error":"model_error"}`.
- **HTTP error names:** `app_closed`, `game_mode`, `not_paired`, `bad_code`, `rate_limited`, `busy`, `bad_messages`, `too_large`, `bad_json`, `bad_host`, `not_found`, `method`, `server_error`, `model_error`.
- Name mapping to the sync-session transport: `app_closed` is `not_open`, `bad_messages` and `bad_json` are `bad_request`, `model_error` is `internal`. The static phone page is served from `/` with a strict CSP.
- No prompts or answers are logged. Unpair removes the device hash.

## Capability query

`caps` / `caps-r` are defined in [device-roles.md](device-roles.md) and [messages.schema.json](messages.schema.json); they ride on the sync session. Over HTTP, `GET /api/status` is the small equivalent. A host that implements the sync session answers `caps` with `brain.serving` false whenever Game Mode is on, no model is loaded, or HariAI is closed.

## Messages (sync-session transport)

All are JSON inside encrypted frames. Shapes: [messages.schema.json](messages.schema.json).

Client to hub:

```json
{"t":"brain-req","id":"r1","model":"optional name",
 "system":"optional system prompt","use_persona":false,
 "messages":[{"role":"user","content":"What is the capital of France?"}],
 "max_tokens":256,"temperature":0.7,"stream":true}
{"t":"brain-cancel","id":"r1"}
```

- `messages` uses the **Anthropic Messages format** (`role` is `user` or `assistant`; `content` is a string or an array of content blocks). Ollama speaks the same shape, so the hub passes it straight through. One client per language covers every brain.
- `id` is chosen by the client, 1 to 40 characters of `[A-Za-z0-9_-]`.
- `system` is the requester's own system prompt. With `use_persona: true` the hub adds its approved persona sections ([persona.md](persona.md)) on its side; the persona text is never sent to the client.
- `model` is optional; the hub uses its default if omitted or answers `model_unavailable`.

Hub to client (all with the request `id`):

```json
{"t":"brain-evt","id":"r1","ev":"start","model":"example-model:8b"}
{"t":"brain-evt","id":"r1","ev":"delta","text":"Paris"}
{"t":"brain-evt","id":"r1","ev":"stop","stop_reason":"end_turn","usage":{"input_tokens":14,"output_tokens":6}}
{"t":"brain-evt","id":"r1","ev":"error","code":"game_mode","message":"..."}
```

Order: `start`, any number of `delta`, then exactly one `stop` or `error`. Nothing follows. An `error` may come without a `start`. `stop_reason` is `end_turn`, `max_tokens` or `cancelled`.

Error codes: `game_mode`, `not_open`, `no_model`, `model_unavailable`, `busy`, `bad_request`, `too_large`, `internal`. `message` is short, human, at most 300 characters; clients may show it or use their own wording for the code.

## Cancel

`brain-cancel` stops generation. The hub answers with `stop` and `stop_reason: "cancelled"`. A dropped connection also cancels.

## Client order of brains

Home brain first, then Claude (only if the user typed their own key), then an on-device model where one exists. The user can change the order. A request that fails with `game_mode`, `not_open` or `no_model` falls through to the next brain and tells the user which one answered.
