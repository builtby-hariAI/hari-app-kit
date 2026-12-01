<!-- Built by Hari - MIT License -->
# Kit review fixes: handoff (branch fix/kit-review)

For Swift and HariAI Windows. Everything below is in `hari-app-kit` on branch `fix/kit-review`. Nothing is pushed.

## 1. Spec changes (Swift and Windows must follow)

| Id | Change | Where |
|---|---|---|
| S1 | Secret digits: refuse **13 or more digits in a row**; a single space or hyphen between digits does not break the run; no word boundary, no upper limit. Regex `\d(?:[ -]?\d){12,}`. Keyword regex is `(password|passwd|api[_-]?key|secret|token)[ \t]*[:=]`, case-insensitive ASCII | memory-and-actions.md, ref.js, memory-merge.json |
| S2 | "Same fact": trim, collapse and lower-case touch **only U+0020 and U+0009**. NBSP and other Unicode spaces are ordinary characters. Lower-casing = Unicode default full mapping, no locale | same |
| S3 | Every "smaller / ascending / sorted / larger": compare **UTF-8 bytes** (= code point order). Not UTF-16, not locale, not Swift `String <` | memory-and-actions.md, ref.js (`cmp`) |
| S4 | Every length limit (fact 500, path 300, schema `maxLength`) counts **Unicode scalar values**. Memory size limits are in UTF-8 **bytes**; a sender keeps a frame under 4 MiB | same, sync-protocol.md |
| S5 | Conflict file: `<name> (conflict <deviceName> <YYYY-MM-DD HHmm> UTC).<ext>`. Device = the **losing** version's origin device (each code point outside `[A-Za-z0-9_-]` becomes one `_`, 30 max). Time = the **losing** version's mtime in UTC. The old `yyyymmdd-hhmmss` form is gone | sync-protocol.md, notes-plan.json |
| S6 | Settings tie (equal `updatedAt`): the larger **canonical JSON** (UTF-8 bytes, keys sorted, no spaces) wins | sync-protocol.md, settings-merge.json |
| S7/S8 | `source` is an exact name match (`constructor` is refused). `date` is shape-checked only (`2026-02-30` accepted); Swift must not use a strict calendar parser | memory-and-actions.md |
| S9 | `actions.log` validation: `action` must be a tools.json name; `undo` is validated; `undo_action.target` is 8 hex; `undo` only on ok, non-dry-run lines | ref.js, actions-log.json |
| S10 | Sealed frames under 17 bytes, frames over 4 MiB and an all-zero X25519 secret are refused; ref.js now enforces and tests this | ref.js |
| S11 | Persona `People` is dropped for a cloud brain (unless "share people" is on); now has a fixture (`cloud_rule`) | persona.json |
| S13/T3 | Safe note path is one normative rule: NFC, no `: * ? " < > |` or backslash, no part ending in dot or space, no Windows device names, `.md`/`.txt` any case, a case-only collision becomes a conflict copy. The tools.json `add_note.path` pattern is only a first filter | memory-and-actions.md, notes-plan.json |
| T1/T2 | **Undo kinds**: `restore_from_trash`, `trash_note` (+`path`), `remove_memory_line` (+`sha256`), `cancel_timer`, `cancel_reminder`. Every kind has an 8-hex `id`. `move_to_trash` with N paths = N log lines, N undo ids. tools.json has `undo_kind` per undoable tool | memory-and-actions.md, tools.json |
| T4 | **One persona rule**: not synced unless `personality.meta.json` has `"sync": true` (default false; Hari opted in). It travels as the optional `persona` string (<= 256 KiB) in `offer`/`reply`, stored only if the receiver's flag is also true. Same wording in persona.md, sync-protocol.md, device-roles.md, DESIGN.md | those files, persona.json `sync_rule` |
| T5 | POST while writes are off = `403 read_only`; unknown method on a known route = `405`; unknown path = `404` | local-api.md |
| T11 | Persona file title: `# Persona` or `# Personality profile (private)` are both read | persona.md |
| L1 | `GET /v1` = exactly `{api, apiVersion, appVersion, readOnly, endpoints}`, `api` = `<app>-local`; `/v1/health` removed | local-api.md, local-api-base |
| L2/L3 | Discovery `app` is lower case in the file; `stop()` only deletes its own discovery file | same |
| UI1 | Pair-code window is **2 minutes** everywhere (locales/en.json fixed) | locales/en.json |
| New tools | `cancel_timer {id}`, `list_timers`, `list_reminders {list?, include_done?}`, `complete_reminder {id}` with schemas and fixtures. `set_timer` and `add_reminder` return `{id}` (8 hex), the undo handle | tools.json, tool-calls.json |
| Swift hub (now spec) | Hub routes `/api/caps`, `/api/control/targets|stats|game_mode|open_app`, commit-then-reveal pairing over HTTP (`/api/pair/commit|reveal|confirm`), token = base64url of the sync `pairKey` (never sent), whois check `403 peer_mismatch`, source classes, rate limits (20 chat, 30 control, 10 pair per minute; 2 streams), refusals `app_closed` / `game_mode` (Game Mode does not refuse caps or control), 9 added error names. From HariAI `feat/apple-home-hub` @ cf15864. **Windows to do:** the Node brain server should adopt commit-then-reveal, whois and the caps/control endpoints. Aligned with the Node hub control (feat/win-hub-control @ 5963843): no 409/503-unavailable and no default-off control scope (future only); PC Manager absent = 502 target_unreachable; optional 403 control_off hook; Windows lists only target hub. Width note: chat `content` is counted in UTF-16 units by both hubs | spec/home-brain.md ("Hub endpoints as implemented by the Swift hub"), fixtures/home-hub.json, messages.schema.json `hub-caps` |
| Proposals | `caps`, `brain-req/evt/cancel` mapping, tombstones (`tombs`), `deletesHeld`, `wipe`/`unpair` (hub-only, Trash rule, owner confirms), persona sync. Each with what each stack does today. (The earlier draft of the hub control endpoints in additions.md section F is superseded by the row above) | spec/additions.md; messages.schema.json (optional fields, `tomb`, `wipe`, `unpair`, `ack`) |

**real_pending:** five new `memory-merge.json` cases (UTF-8 order, tab collapse, NBSP, tie text) are marked `real_pending`. The HariAI Windows `services/sync/memory-merge.js` still compares UTF-16 and collapses every `\s`; it must change to pass them. The test skips the real-code comparison for those cases only.

## 2. Code changes

- Updater: default `'error'` listener (log + state `error`), never throws; shared state/channel words with the UI; `createUpdatesApi`; `keysFile`; mandatory `hariExpires`; `hariNextKey` rotation; a channel switch during a check re-checks; an update announced while paused downloads on resume. Template fixed. `sign-update.js` adds expiry and next key. `gen-update-key.js` `generate(folder, {insideGit})`; the key test uses os.tmpdir() and always cleans up.
- scan.ps1 / scan.sh: a missing name list fails (exit 3; `-AllowMissingNames` / `ALLOW_MISSING_NAMES=1` for a loud partial pass); `*_TOKEN=`, `*_SECRET=`, `*_KEY=`, AWS, Stripe, Slack, private key blocks; `-LiteralPath`, unreadable files reported, names checked in paths, `HARI_SCAN_NAMES_FILE`. Fixtures are built at run time (`scripts/test/scan.test.js`). release.ps1 checks key and clean tree first and passes `--target`.
- Nearby: reserved names by the part before the first dot; `uniquePath` reserves with `wx` and numbers `(2),(3)...`; Taildrop polling single-flight; no `onIncoming` hook = keep files, `taildrop-pending` event, `acceptTaildrop` / `discardTaildrop`.
- local-api-base: spec `GET /v1`, `writeEnabled`, `403 read_only`, lower-case `app`, safe `stop()`, `rotateToken()`.
- Packaging: one scope `@builtbyhari/*`; every kit `package.json` now says `"license": "MIT"` and `"author": "Built by Hari"` (face was UNLICENSED, brand had none); docs/USING-THE-KIT.md updated.
- Licence gate: `scripts/licence-check.js <app-dir> [--allow file]` walks the production dependency tree (dependencies and installed optionalDependencies) and fails (exit 1) on GPL, AGPL, LGPL, non-commercial, UNLICENSED, missing or unknown licences; SPDX `OR`/`AND` handled; reviewed exceptions go in `scripts/licence-allow.json` (empty today). Called from `release.ps1` (before build) and `release-mac.sh` (`APP_DIR`, default `template`); the app needs `npm ci --omit=dev` first. Tested in `scripts/test/licence-check.test.js`.

## 3. Research items and effort

| Item | Status | Effort left |
|---|---|---|
| (1) Pairing commit-then-reveal | Already the spec (section 5) with a fixture; added a negative test (`pairCommitOk`) | none |
| (2) local-api Host/Origin, constant-time compare, rotation | Host/Origin and constant-time compare already existed and are kept; added `rotateToken()` with a test | none (callers re-read the token file) |
| (4) Memory IDs + HLC, notes version vectors | Not implemented; described in additions.md section H. Needs `hariai-sync/2`, a migration of memory.md lines and the notes manifest, new fixtures, both stacks | about 3-5 days across Node and Swift |
| (5) Manifest expiry, no-rollback, next key | Done (see above). minisign file format not adopted | about half a day for minisign |

## 4. Not verified

Only the Swift home hub (cf15864) was read from source; the other "Status" lines in additions.md come from CODE-REVIEW-swift.md. Sections C to E of additions.md are proposals to confirm against the real code. The hub fixture holds shapes, error names, limits and derivations, not the 48 Node-generated request vectors (`gen-hub-vectors.js` stays the source for those). gitleaks is not installed here, so scan layer 1 did not run.


## Release candidate 2 (feat/kit-rc2)

Merged in order: fix/kit-review, feat/setup-profile (scope renamed to `@builtbyhari/setup`), feat/persist, feat/mac-release (release-mac.sh now hard-fails on `scripts/licence-check.js`, directory via `LICENCE_DIR`, default `template`), feat/usb-installer, feat/e2e. feat/backend-fuzz had no commits (its nearby fuzz tests are untracked in `_wt/kit-fuzz` and were NOT merged).

Security re-review fixes (each has a test):
- USB online path: same Ed25519 check as stick builds, bound to app + channel + expiry + version; repositories hardcoded in the launcher (the stick manifest `repo` is ignored); the stick signature is also bound to the app id. One install run at a time (named mutex); Install cannot be re-enabled mid-run.
- Setup import: pairing-key HMAC plus a confirm for any change to role, hub, transports or sync; unsigned bundles may only change cosmetic settings. Legacy `sync: true` never enables personality.
- Update signing: `hariAppId` and `hariChannel` inside the signed manifest (`HARI_UPDATE_APP_ID` required when signing; `release.ps1` sets it from `-Repo`).
- Nearby: HTTPS only; strict Content-Length; `stop()` cuts connections and nothing prompts unless running (503); a port clash or failed discovery leaves nothing listening; `parseAddress` handles IPv6 and bad ports; body timeout; receiver `cancel(sessionId)`.
- Mac release: SUPublicEDKey must equal the signing key, build numbers must increase (`appcast.js check-build`), entitlements preserved.
- Game Mode (matches Swift): pause and light hold only local AI. `decide()` now returns `localAiHeld` instead of `assistantPaused` and has no `game-mode-pause` brain reason. Setup vectors regenerated with the Swift generator into a scratch folder: `decide`, `conflicts`, `presets`, `validation`, `wizard` and `portable-export` are byte-identical to the Swift branch; `migration.json` (personality false for legacy `sync: true`) and `portable-import.json` (generator must now pass pairKey/confirm) differ and must be regenerated on the Swift branch.
