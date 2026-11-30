<!-- Built by Hari - MIT License -->
# Home brain: request and stream protocol (spec 1)

A paired device (usually a phone) asks the **hub's model** to answer, and gets the answer streamed back. Fixture: `fixtures/home-brain.json`. Everything here is a **spec addition**; the prototype sync code does not do it yet.

## Rules

1. **Paired devices only.** A home brain request rides on the authenticated, encrypted session of [sync-protocol.md](sync-protocol.md) section 6. An unpaired device cannot open a session, so it gets nothing.
2. **Only while HariAI is open** on the serving machine. HariAI never starts itself, so if it is closed nothing listens and the client sees a refused connection. The client shows the "open HariAI on your other device" card.
3. **Refused while Game Mode is on** (`game_mode` error), using PC Manager's `game_mode` or HariAI's own full-screen-game check.
4. The serving model unloads after idle as usual. A request may wait for the model to load.
5. **Text only.** The hub returns text. Tools run on the device that asked, under its own rules (Game Mode, undo, `actions.log`). The hub never executes a tool for a satellite.
6. One request at a time per peer (`busy` otherwise). Limits: whole request at most 1 MiB, at most 200 messages, `max_tokens` at most 32768.
7. The hub does not log prompts or answers.

## Messages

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
