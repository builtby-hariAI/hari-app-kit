<!-- Built by Hari - MIT License -->
# Built by Hari: shared spec v1

Windows apps are Electron + Node. Apple apps are native Swift. They share **formats and protocols**, not code. This folder is the single written source for those formats, plus golden test files (fixtures) that the Node code and the Swift code must both pass.

Rule: a change to anything here is its own commit, and the fixtures change in the same commit. Both test suites must stay green before it merges.

| File | What it defines |
|---|---|
| [tools.json](tools.json) | Tool schemas (JSON Schema, Anthropic Messages tool format). Names come from [../docs/CONVENTIONS.md](../docs/CONVENTIONS.md). |
| [memory-and-actions.md](memory-and-actions.md) | `memory.md` and `actions.log` rules, notes folder rules, undo. |
| [local-api.md](local-api.md) | The 127.0.0.1 HTTP API between apps on one machine. |
| [sync-protocol.md](sync-protocol.md) | Device sync over Tailscale: framing, handshake, pairing code, encryption, merge rules. |
| [device-roles.md](device-roles.md) | Hub and satellite, plug-and-play with partial setups. |
| [home-brain.md](home-brain.md) | Request and stream protocol so a phone can use another device's model. |
| [persona.md](persona.md) | The private personality profile file. |
| [additions.md](additions.md) | Spec additions and proposals: `caps`, `brain-*`, tombstones, `deletesHeld`, `wipe`/`unpair`, hub control endpoints, persona sync, spec 2 ideas. |
| [nearby.md](nearby.md) | Nearby share: LocalSend v2 wire format, discovery, accept prompt, limits (package `packages/nearby`). |
| [assistant-v3.md](assistant-v3.md) | **Assistant spec v3**: instant answers, tool manifest (with the MCP tool list for Claude), memory v3, persona layers, device actions, handoff, voice events. Fixtures in `fixtures/assistant-v3/`, one per package. No wake word anywhere. |
| [messages.schema.json](messages.schema.json) | JSON Schemas for every protocol message and local API body. |
| [fixtures/](fixtures/) | Golden files, all JSON. |
| [test/spec.test.js](test/spec.test.js) | `node --test spec/test/spec.test.js` loads every fixture and checks it. |
| [test/assistant-v3.test.js](test/assistant-v3.test.js) | Checks every v3 fixture against [test/ref-v3.js](test/ref-v3.js), the v3 reference rules. |
| [test/ref.js](test/ref.js) | Small reference implementation of the rules, written from the spec text. |
| [tools/gen-handshake-fixture.js](tools/gen-handshake-fixture.js) | Regenerates the handshake fixture from the real sync crypto code. |

## Fixtures

| Fixture | Both stacks must reproduce |
|---|---|
| `tool-calls.json` | Valid and invalid inputs for every tool. |
| `memory-merge.json` | Parse, reject and merge results for `memory.md`. |
| `actions-log.json` | Valid and invalid `actions.log` lines. |
| `notes-plan.json` | Which notes to fetch, who wins a conflict, conflict file names, safe paths. |
| `settings-merge.json` | Settings allowlist and last-writer-wins. |
| `sync-handshake.json` | Pairing code, session keys, MACs and sealed frames from fixed **test** keys. |
| `local-api.json` | Discovery file, request and response examples, refusals. |
| `home-brain.json` | Capability message and streamed request exchanges. |
| `device-roles.json` | Role and "add this" card for each partial setup. |
| `persona.json` | Personality file parsing and which sections reach the prompt. |

## Running the tests

```sh
node --test spec/test/spec.test.js
```

The handshake fixture is checked twice: against `test/ref.js` (always) and against the real app code `services/sync/crypto.js` when it is on disk. Set `HARI_SYNC_DIR` to the folder holding `crypto.js` and `memory-merge.js` if it is not at the default path. If the folder is missing, that check is skipped and `ref.js`, which holds the same minimal functions, is the check.

## Versioning

Everything here is **spec 1**. Additions that old code can ignore keep the number. A change that old code cannot handle raises the number and the protocol string (`hariai-sync/1` becomes `hariai-sync/2`).

## Status of the prototype code

The prototype services follow this spec. Reconciled on 30 Nov 2026: local API discovery (`<app>.json` in `HariApps/discovery`, written by `packages/local-api-base`), the home brain HTTP transport (HariAI `services/brain`), the persona file (HariAI persona builder) and `undo_info`. Still **spec additions** (no code yet): the sync-session forms of `caps` and `brain-req`, `GET /v1/game_mode` pass-through, and `persona` use inside the brain (`use_persona`).
