<!-- Built by Hari - MIT License -->
# Status and progress

Last updated: 2026-11-30. Based on commit `2b0ba77` on `main` (kit version 0.3.0, spec 1).

Legend:

- ✅ done: implemented and covered by a test, or committed output.
- 🟡 partial: specified but no code, or present but not verified by `npm test`.
- ⬜ not started, or named in a plan but not in this repo.

Progress per area = (✅ + ½ × 🟡) ÷ items. Items marked TBD are not counted.

Test run used as evidence: `npm test` (`scripts/run-tests.js`) on Linux, Node 22: 97 tests in 14 files; 94 pass, 2 skipped, 1 fails (see [Known issues](#known-issues)).

## Summary

| Area | Items | Counts | Progress |
|---|---|---|---|
| [Spec v1](#spec-v1) | 18 | 12 ✅, 3 🟡, 3 ⬜ | 75% |
| [Node packages](#node-packages) | 16 | 12 ✅, 2 🟡, 2 ⬜ | 81% |
| [Template and scripts](#template-and-scripts) | 13 | 3 ✅, 7 🟡, 3 ⬜ | 50% |
| **Overall** | 47 | 27 ✅, 12 🟡, 8 ⬜ | **70%** |

## Spec v1

Tests are in [spec/test/spec.test.js](../spec/test/spec.test.js) (18 tests; the line number is where each test starts).

| Item | Status | Evidence |
|---|---|---|
| Tool schemas ([tools.json](../spec/tools.json)) and valid/invalid inputs | ✅ | `tool-calls.json`; tests at lines 32 and 48 |
| `memory.md` parse, reject, merge | ✅ | `memory-merge.json`; test line 60 |
| `actions.log` lines, `undo`, `undo_info` | ✅ | `actions-log.json`; test line 73 |
| Notes sync plan, winner rule, conflict names, safe paths | ✅ | `notes-plan.json`; test line 80 |
| Settings allowlist and last-writer-wins | ✅ | `settings-merge.json`; test line 89 |
| Sync framing, pairing and session handshake (reference code) | ✅ | `sync-handshake.json`, [spec/test/ref.js](../spec/test/ref.js); tests at lines 96, 103, 126, 177 |
| Handshake fixture checked against the real sync code | 🟡 | Test line 148 exists but is skipped unless `HARI_SYNC_DIR` points at `services/sync` (that code is in HariAI, not here) |
| Sync LAN mode bound to the private address only | ⬜ | Marked **spec addition** in [sync-protocol.md](../spec/sync-protocol.md) section 1 |
| Local API discovery, exchanges, refusals | ✅ | `local-api.json`; test line 181; implemented in `packages/local-api-base` |
| `GET /v1/game_mode` pass-through on HariAI | ⬜ | Spec addition, "no code yet" in [spec/README.md](../spec/README.md) |
| Home brain HTTP transport | ✅ | `http` block in `home-brain.json`; test line 243; implemented in HariAI `services/brain` per [home-brain.md](../spec/home-brain.md) |
| Home brain sync-session transport (`brain-req`, `brain-evt`, `brain-cancel`) | 🟡 | Schema and fixture, test line 197; "no code yet" |
| Device roles, "add this" card rules | ✅ | `device-roles.json`; test line 215 |
| `caps` / `caps-r` over the sync session | 🟡 | Schema and fixture; "no code yet" |
| Persona file parsing, approved sections only | ✅ | `persona.json`; test line 233 |
| `use_persona` inside the home brain | ⬜ | Field in `messages.schema.json` only; "no code yet" |
| Nearby share (LocalSend v2 wire format) | ✅ | [nearby.md](../spec/nearby.md); implemented and tested in `packages/nearby` |
| Message and local API schemas ([messages.schema.json](../spec/messages.schema.json)) | ✅ | Validated by tests at lines 177 and 197 |
| Swift test suite passes the same fixtures | TBD | No Swift code in this repo |

Also checked: a scan for personal-data markers in `spec/` (test line 253) ✅.

## Node packages

| Item | Status | Evidence |
|---|---|---|
| `updater`: channels, pause, interval, events | ✅ | `packages/updater/test/updater.test.js`, 8 tests pass |
| `updater`: signed manifest check (no downgrade, checksums) | ✅ | `packages/updater/test/signature.test.js`; [UPDATE-SIGNING.md](UPDATE-SIGNING.md) |
| `updater`: release signing scripts (`gen-update-key.js`, `sign-update.js`) | ✅ | "release scripts" test in `signature.test.js` |
| `updater`: suite passes on every OS | 🟡 | 1 test fails on Linux (see [Known issues](#known-issues)); Windows and macOS results TBD |
| `electron-builder-base`: shared config | ✅ | `electron-builder.base.yml`, used by `template/electron-builder.yml` |
| `electron-builder-base`: tests | ⬜ | `run-tests.js` reports "no tests" |
| `local-api-base`: server, token, discovery, client | ✅ | `packages/local-api-base/test/api.test.js`, 4 tests pass |
| `ui`: first run, settings, badge, report, theme, i18n | ✅ | `packages/ui/test/ui.test.js`, 7 tests pass; `demo.html` |
| `nearby`: LocalSend v2 send and receive | ✅ | `protocol`, `server`, `transfer` tests (commit `3134bd2`) |
| `nearby`: security defaults (mutual TLS, PIN, sessions, Mark-of-the-Web) | ✅ | `security.test.js`, 10 tests; Windows-only real-file check skipped off Windows |
| `nearby`: Taildrop adapter and Tailscale peers | ✅ | `tailscale.test.js`, 5 tests |
| `nearby`: drop-zone UI | ✅ | `packages/nearby/ui/` with `demo.html` and `fake-backend.js` |
| `face`: `<hari-face>` element and state model | ✅ | `packages/face/test/face-core.test.js`, 9 tests (commit `23396ac`) |
| `face`: SwiftUI port | 🟡 | [SWIFT-PORT.md](../packages/face/SWIFT-PORT.md) notes only, no Swift code here |
| `brand`: icon, tray and favicon sets | ✅ | `packages/brand/out/` committed (commit `7983bf1`) |
| `brand`: tests | ⬜ | `run-tests.js` reports "no tests"; the build needs Electron |
| `nearby`: manual interop with the LocalSend app | TBD | `packages/nearby/scripts/interop.js` exists; no recorded result |

## Template and scripts

| Item | Status | Evidence |
|---|---|---|
| `template/` Electron starter | ✅ | `template/test/settings.test.js` passes |
| Root test runner `scripts/run-tests.js` | ✅ | Runs 7 units with explicit file lists |
| Update key and signing scripts | ✅ | Covered by the updater "release scripts" test |
| `test.ps1` / `test.sh` | 🟡 | Present; not run by `npm test` |
| `scan.ps1` / `scan.sh` | 🟡 | Present; not run by `npm test` |
| `pre-push` hook and installers | 🟡 | `scripts/hooks/pre-push`, `install-hooks.*`; not tested |
| `build.ps1` | 🟡 | Present; not tested |
| `release.ps1` / `release-mac.sh` | 🟡 | Present; signing part tested, the rest not |
| `ram-check.ps1` / `ram-check.sh` | 🟡 | Present; not tested |
| `vendor-into.ps1` | 🟡 | Present; documented in [USING-THE-KIT.md](USING-THE-KIT.md); not tested |
| `build-mac.sh` | ⬜ | Named in [DESIGN.md](DESIGN.md) section 8; not in repo |
| `swift/` (HariKit Swift package) | ⬜ | Named in DESIGN.md section 12; not in repo |
| `template-swift/` | ⬜ | Named in DESIGN.md section 12; not in repo |

## Known issues

Found while writing this page. Nothing here was changed: this branch only touches docs.

| Issue | Where | Effect |
|---|---|---|
| Test expects `latest.yml`, but on Linux the manifest is `latest-linux.yml` | `packages/updater/test/signature.test.js` line 53; `manifestName()` in `src/signature.js` | `npm test` fails on Linux; likely passes on Windows (not verified) |
| Package test script leaves out `security.test.js` | `packages/nearby/package.json` | `npm test` inside `packages/nearby` skips 10 security tests; the root runner includes them |
| Comment says releases come from `.github/workflows/release.yml` | `packages/electron-builder-base/electron-builder.base.yml` | Out of date: workflows were removed in `221c160` |
| "Using it from the other side" still says `api.json` | `spec/local-api.md` | The discovery section uses `<app>.json` |
| `face` is `"license": "UNLICENSED"` | `packages/face/package.json` | Differs from the repo's MIT license |
| LICENSE mentions `installer/payload/...` | `LICENSE` | Those folders are not in this repo |

## History

| Commit | Date | What |
|---|---|---|
| `8c4cba8` | 2026-11-30 | Initial import, kit 0.1.0 |
| `f71168d` | 2026-11-30 | Updater, shared builder config, template, build/scan scripts |
| `221c160` | 2026-11-30 | Local test/scan/ram-check/release scripts, pre-push hook; GitHub workflows removed |
| `eb06661` | 2026-11-30 | Spec v1 and fixtures; DESIGN v2 for two apps |
| `34a996a` | 2026-11-30 | `ui` package |
| `97cbbca` | 2026-11-30 | `local-api-base` package |
| `3134bd2` | 2026-11-30 | `nearby` package |
| `dbc95a5` | 2026-11-30 | `brand` package |
| `23396ac` | 2026-11-30 | `face` package |
| `2b0ba77` | 2026-11-30 | Integration: spec reconciliation, signed updates, nearby hardening, one test runner |
