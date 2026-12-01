<!-- Built by Hari - MIT License -->
# Spec additions and proposals (spec 1, additive)

Things the Swift side already implements (or needs) that the original spec did not cover, written down so Swift and HariAI Windows can converge on one text. Each section says **Status** (what each stack does today, from the 30 Nov 2026 code reviews; "verify" means it was not re-read on disk for this document) and the **Rule** proposed. Additions are optional fields and new messages, so spec 1 peers ignore them (the protocol string stays `hariai-sync/1`). Anything marked **PROPOSAL** is not final until both stacks pass its fixture.

## A. Capability query: `caps` / `caps-r`

Rule: already in [device-roles.md](device-roles.md) and `messages.schema.json` (`caps`, `caps-r`). First encrypted message `caps`, answer `caps-r` with `spec`, `role`, `app_version`, `brain`, `game_mode`, `features`. `brain.serving` is false when Game Mode is on.

Status: Swift sends/answers a `caps` of its own shape and the `role` it claims inside `offer`; it does not answer a first message of `caps` (the peer sees a closed connection). HariAI Windows (Node `win/services/sync`) has neither.

**Rule added:** a peer's role is **never learned from a message**. It is set once, at pairing, by the owner ("Make this the hub"), stored locally, and `caps-r.role` is informational only. Any code that trusts `offer.role` or `caps-r.role` to authorise an action (wipe, unpair, brain) is wrong.

## B. Home brain over the sync session: `brain-req` / `brain-evt` / `brain-cancel`

Rule: [home-brain.md](home-brain.md) and the schemas. Messages are Anthropic-format (`system` is a separate field), carry an `id`, are limited to 1 MiB, 200 messages, `max_tokens` at most 32768; events are `start`, `delta`, `stop` (with `stop_reason` and optional `usage`), `error` (with `code` and `message`). `brain-cancel {id}` ends generation with `stop` and `stop_reason: "cancelled"`; a dropped connection also cancels.

Status: Swift sends `brain` / `brain-token` / `brain-end` / `brain-refused` instead, with its own fields, so it does not interoperate with a spec-following hub. HariAI Windows implements only the HTTP transport (port 47822, NDJSON `{token}` / `{done}` / `{error}`).

**Rule added (the mapping both transports share):** HTTP `token` line = `brain-evt` `delta`; `done` = `stop` with `stop_reason: "end_turn"`; `error` = `error` with the mapped code (table in home-brain.md). `brain-refused` (Swift) = `brain-evt` `error` with `code: "game_mode"` or `not_open`. Swift should switch to the spec names; until then the Windows hub may accept the Swift names as a compatibility shim, but only on the sync session.

## C. Tombstones (deletes) for notes: PROPOSAL

Status: Swift sends `tombs` inside `offer`/`reply` and trashes notes on the peer. Windows does not propagate deletes (a note deleted on one device comes back). Memory has no tombstones (see memory-and-actions.md, "Known limit").

**Rule:** optional field `tombs` (array, at most 5000) in `offer` and `reply`: `{"p": "<safe note path>", "h": "<sha256 hex of the content that was deleted>", "t": <ms when deleted>}`.
- The deleting device records a tombstone when a note that was in its last good manifest (`base`) disappears. It keeps tombstones 90 days.
- A receiver applies a tombstone only if its own copy still has hash `h` (nobody changed it since). Then it moves the note to the **Trash or Recycle Bin**. It **never deletes permanently**. If its copy differs, the edit beats the delete: the note stays and is offered back on the next sync.
- A tombstone older than the note's current `m` is ignored (the note was re-created).
- **Mass-delete guard:** if applying the tombstones would trash more than 20 notes **and** more than half of the notes, or if the sender's notes folder is missing or unreadable, the receiver applies **none** of them and reports the count as `deletesHeld` (below). A sender must not create tombstones when its notes folder is missing/empty because of an unmounted or evicted volume.

## D. `deletesHeld`: PROPOSAL

Status: Swift only (UI shows "N deletions waiting"); not in the Node prototype.

**Rule:** optional integer `deletesHeld` (0 or more) in `reply`: the number of the peer's tombstones the replying device did **not** apply because of the mass-delete guard (C). The owner can approve them in the UI, after which the next sync applies them (to the Trash). A device that sends tombstones and sees `deletesHeld > 0` shows "N deletions are waiting for approval on <device>".

## E. `wipe` and `unpair`: PROPOSAL

Status: Swift has `wipe` and `unpair` control messages and a `wipeLocal` that removes `memory.md`, its `.bak` and every note with no Trash, accepting a command from whichever peer *claims* to be hub in its `offer` (review finding: any paired device can wipe a satellite). Windows has local `unpair(id)` and `forgetAll()` only.

**Rule:** both are sent inside an authenticated session as `{"t":"wipe"}` and `{"t":"unpair"}`; the answer is `{"t":"ack","ok":true|false}`.
- Accepted **only from the device the owner designated as hub at pairing** (section A), never from a claimed role.
- `unpair`: the receiver deletes that peer's pair key and sync state, and shows "unpaired". It keeps its data.
- `wipe`: asks the receiver to remove its synced copy of `memory.md` and the notes. The receiver **asks its owner to confirm** on its own screen first (a lost phone cannot confirm, so an unconfirmed wipe is retried at next open; the hub also unpairs it, which cuts it off). It then **moves** everything to the Trash or Recycle Bin (never permanent delete, "nothing deletes permanently") and keeps `memory.md.bak`; notes with unsynced local changes are kept in the Trash for recovery. The pair key is deleted only after a confirmed `unpair`.
- `wipe` and `unpair` are not tools, so they are **not** written to `actions.log` (its `action` must be a tools.json name). Each app records them in a separate `devices.log` (same line format, `action` is `wipe` or `unpair`, never synced). Swift and Windows to confirm.

## F. Hub control endpoints for the phone

**Now specified from the Swift implementation: see [home-brain.md](home-brain.md#hub-endpoints-as-implemented-by-the-swift-hub-spec-30-nov-2026)** (routes `/api/control/targets|stats|game_mode|open_app`, `/api/caps`, commit-then-reveal pairing with the token derived from `pairKey`, the whois check `403 peer_mismatch`, rate limits, `app_closed` / `game_mode` refusals) and `fixtures/home-hub.json`. The older draft text of this section (a `controlToken` HKDF with its own info string, a hyphenated `/api/control/game-mode`, an `/open-app` taking only an app name) is **superseded**: the real endpoints use underscores, a `target`, and one token that is the sync `pairKey`. Remaining proposals for Windows: adopt commit-then-reveal and the whois check in `win/services/brain`; the Node brain server should serve `/api/caps` and the control endpoints.

## G. Persona sync

See [persona.md](persona.md): not synced unless `"sync": true`; optional `persona` string in `offer`/`reply`.

## H. Possible spec 2 (not specified here)

Larger redesigns suggested by the research report. They change what is stored or sent, so they need `hariai-sync/2` and a migration; effort estimates are in `docs/handoff/kit-review-fixes.md`.
- **Memory facts with stable IDs and hybrid logical clock (HLC) timestamps** instead of `date` + text matching: removes the "same fact" text heuristic and allows real deletes (`deleted` entries) and edits.
- **Notes with version vectors** instead of `base` hash + mtime: detects concurrent edits without clocks, and removes the need to trust `m`.
