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
