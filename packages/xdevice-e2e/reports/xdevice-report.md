# Cross-device backend E2E report (PC <-> Mac hub)

Result: **10/10 scenarios passed**, 203 checks, **8 bug(s)** and **5 gap(s)** found in product code (not fixed here). Run took 201.4 s on win32 x64, Node v24.22.3.

Local only: loopback 127.0.0.1, one port per simulated device, one Node process per device, mock model (no Ollama), no 0.0.0.0 bind (a guard in every device process refuses it).

## Code under test (real implementations, required by path, not copied)

| Component | Worktree | Branch | Commit | Uncommitted files |
|---|---|---|---|---|
| HariAI sync (the implementation actually loaded) | `_wt/hariai-sync/win/services/sync` | feat/win-sync-roles | `ee977c1` - sync: hub/satellite roles from local records, tombstones and | 0 |
| HariAI integration (brain, local-api, PcManagerLink, settings) | `_wt/hariai-int/win` | feat/win-integration | `8900ffa` - win: robot-face orb check, phone push-to-talk by keyboard an | 2 |
| hari-app-kit (local-api-base, nearby) = this worktree | `_wt/kit-xdevice` | feat/xdevice-e2e | `6154c57` - xdevice-e2e: cross-device backend end-to-end suite (PC <-> M | 1 |
| PC Manager (game_mode, game_detect) | `_wt/pcm-features/electron/api` | feat/beta-features | `d444288` - Windows Beta features: Game Mode engine, compact home, local | 0 |

Sync implementation used: `_wt/hariai-sync/win/services/sync`. The hariai-sync worktree (branch feat/win-sync-roles, HEAD `ee977c1`, 0 uncommitted file(s)) is 1 commit(s) ahead of the integration branch (`8900ffa`), so it is USED: roles, hub wipe, tombstones, Trash and brain-over-sync are exercised.

## Scenarios

| # | Scenario | Result | Checks | Product findings |
|---|---|---|---|---|
| S01 | Pair hub and connected devices with the 6-digit code | PASS | 21/21 | 0 |
| S02 | Memory and notes sync both ways across hub + two connected devices, with conflicts | PASS | 16/16 | 0 |
| S03 | Deletes propagate (tombstones) for notes and memory facts, with Trash and mass-delete protection | PASS | 15/15 | 2 |
| S04 | Hub offline: the connected device falls back cleanly, then catches up on reconnect | PASS | 16/16 | 1 |
| S05 | Game Mode on the PC pauses the PC AI; the Mac hub keeps answering the iPhone | PASS | 34/34 | 2 |
| S06 | Home-brain request from a connected device streams from the hub (and falls back when the hub is gone) | PASS | 24/24 | 0 |
| S07 | A rogue unpaired device is refused everywhere (sync, home brain, PC Manager API, Nearby) | PASS | 25/25 | 3 |
| S08 | A paired device that claims to be the hub cannot wipe; only the recorded hub can, and only with the person's yes | PASS | 23/23 | 2 |
| S09 | Nearby file send between PC and Mac with a PIN (LocalSend protocol over HTTPS on loopback) | PASS | 15/15 | 0 |
| S10 | Settings sync (allowlist, last writer wins) and settings export/import | PASS | 14/14 | 3 |

## Product findings (bugs and gaps; product code was NOT changed)

| # | Kind | Severity | Finding | Where (file:line) | Seen in |
|---|---|---|---|---|---|
| 1 | bug | medium | The sensitive-data rule is not enforced on the `want` list: a paired satellite can pull any note file from another satellite (or a hub) by path | `_wt/hariai-sync/win/services/sync/index.js:294` | S08 |
| 2 | bug | medium | No mass-delete guard for memory facts: one tombstone batch from a paired satellite empties the hub memory.md | `_wt/hariai-sync/win/services/sync/index.js:225` | S08 |
| 3 | gap | low | Deletes only propagate when the host passes extensions:true; with the default (spec 1) a deleted note returns at the next sync | `_wt/hariai-sync/win/services/sync/index.js:73` | S03 |
| 4 | gap | low | Sync handshake waits a fixed 10 s for a hub that accepts the connection but never answers | `_wt/hariai-sync/win/services/sync/index.js:363` | S04 |
| 5 | bug | low | HariAI ai/core createPcManagerGameMode() default looks for PC-Manager/api.json under BuiltByHari, but PC Manager (kit local API) writes HariApps/discovery/pcmanager.json | `_wt/hariai-int/win/ai/core/src/pcmanager.js:7` | S05 |
| 6 | gap | low | Game Mode link fails open: if PC Manager stops or hangs mid-game, HariAI treats it as "Game Mode off" and the PC AI resumes | `_wt/hariai-int/win/electron/pcm.js:63` | S05 |
| 7 | bug | low | Any unpaired device that reaches the sync port can burn the open pairing window, so the owner's own pairing then fails | `_wt/hariai-sync/win/services/sync/index.js:489` | S07 |
| 8 | bug | low | Eight silent unauthenticated connections lock every paired device out of sync for ~10 s, repeatably | `_wt/hariai-sync/win/services/sync/index.js:548` | S07 |
| 9 | bug | low | Home brain: five wrong guesses by anyone burn the owner's current 6-digit code (pairing DoS) | `_wt/hariai-int/win/services/brain/index.js:79` | S07 |
| 10 | bug | low | Settings sync accepts any value type/size and any timestamp: a paired device can pin a setting 10 years into the future and stuff 400 KB into it | `_wt/hariai-sync/win/services/sync/settings-sync.js:22` | S10 |
| 11 | gap | low | No dedicated settings export/import exists; SettingsStore.set() (the only import path) accepts homeBrain and lanMode from a file | `_wt/hariai-int/win/electron/settings.js:60` | S10 |

1. **The sensitive-data rule is not enforced on the `want` list: a paired satellite can pull any note file from another satellite (or a hub) by path** (bug, medium) at `_wt/hariai-sync/win/services/sync/index.js:294`. plan(peer).sens only gates the manifest, memory and tombstones. runResponder() then serves snapshotFiles(w.paths) for whatever paths the peer sends, even when p.useNotes is false. A device that is paired but must not see notes (satellite to satellite, or a hub that chose not to cache) receives: pc-only-secret.md:victim private note | h2-note-1.md:h2 1. Fix: snapshotFiles(p.useNotes ? w.paths : []).
2. **No mass-delete guard for memory facts: one tombstone batch from a paired satellite empties the hub memory.md** (bug, medium) at `_wt/hariai-sync/win/services/sync/index.js:225`. Notes are protected by looksLikeMassDelete(); facts are not: mergeMem() applies every tombstone it is given (up to 500 per message). A compromised or buggy satellite removed 5 of 5 facts from the hub in one session, with no confirmation. The facts land in the hub Trash (90 days), so it is recoverable, but it is the wipe the role rules are meant to prevent.
3. **Deletes only propagate when the host passes extensions:true; with the default (spec 1) a deleted note returns at the next sync** (gap, low) at `_wt/hariai-sync/win/services/sync/index.js:73`. By design (spec additions are opt-in), but any app that forgets the flag silently resurrects deleted private notes and facts. The Windows host must pass extensions:true.
4. **Sync handshake waits a fixed 10 s for a hub that accepts the connection but never answers** (gap, low) at `_wt/hariai-sync/win/services/sync/index.js:363`. The PC UI would show "syncing" for 10 s per attempt; there is no shorter first-response timeout or cancel. Not a data risk.
5. **HariAI ai/core createPcManagerGameMode() default looks for PC-Manager/api.json under BuiltByHari, but PC Manager (kit local API) writes HariApps/discovery/pcmanager.json** (bug, low) at `_wt/hariai-int/win/ai/core/src/pcmanager.js:7`. The shell avoids it by passing its own PcManagerLink (electron/pcm.js, which reads both), but any engine built without cfg.gameMode silently never sees Game Mode: it would look for api.json while PC Manager writes pcmanager.json. Also its discover() would reject the new file shape only if host differs (it does not).
6. **Game Mode link fails open: if PC Manager stops or hangs mid-game, HariAI treats it as "Game Mode off" and the PC AI resumes** (gap, low) at `_wt/hariai-int/win/electron/pcm.js:63`. refresh() maps an unreachable API to active:false, so a PC Manager crash/restart during a game lets the home brain start the model again and cost FPS. Keeping the last known state for a short grace period would avoid it.
7. **Any unpaired device that reaches the sync port can burn the open pairing window, so the owner's own pairing then fails** (bug, low) at `_wt/hariai-sync/win/services/sync/index.js:489`. handlePair() calls closePairing() as soon as ANY pair-commit arrives, before the 6-digit code is checked. One stray connection (or port scanner) makes the owner re-open pairing; repeatable forever. The code stays safe, it is only a nuisance/DoS. Fix idea: close the window only after a code mismatch, and ignore connections that never complete the commit.
8. **Eight silent unauthenticated connections lock every paired device out of sync for ~10 s, repeatably** (bug, low) at `_wt/hariai-sync/win/services/sync/index.js:548`. onConnection() counts a connection as active for the whole 10 s first-message timeout and caps ALL clients at 8. A rogue (any device on the tailnet / LAN) holding 8 idle sockets blocks paired devices indefinitely. Per-source caps and a ~2 s pre-auth timeout would fix it.
9. **Home brain: five wrong guesses by anyone burn the owner's current 6-digit code (pairing DoS)** (bug, low) at `_wt/hariai-int/win/services/brain/index.js:79`. tryPair() sets pairing = null after 5 bad attempts from any source, so a stranger on the tailnet/LAN can keep the owner from ever pairing a phone. The attempt counter is global rather than per source.
10. **Settings sync accepts any value type/size and any timestamp: a paired device can pin a setting 10 years into the future and stuff 400 KB into it** (bug, low) at `_wt/hariai-sync/win/services/sync/settings-sync.js:22`. mergeSettings() only compares updatedAt numbers. A remote updatedAt in the future makes that key win forever (the person's own later change loses), and the value is not type- or length-checked before settings.apply(). tombstones.js already rejects timestamps more than 24 h ahead; settings-sync.js does not. The key allowlist limits the blast radius to theme, accent, locale, launchPad, showBuiltByHari.
11. **No dedicated settings export/import exists; SettingsStore.set() (the only import path) accepts homeBrain and lanMode from a file** (gap, low) at `_wt/hariai-int/win/electron/settings.js:60`. There is no exportSettings/importSettings API or UI in the Windows code, so this scenario drives SettingsStore.get()/set(). Whatever builds Import on top must exclude or confirm homeBrain, lanMode and the update channel; normalize() currently lets all of them through.

## Loopback evidence (every listening socket, per scenario)

| Scenario | Device | Listening on | Refused by guard |
|---|---|---|---|
| S01 | pc | - | none |
| S01 | laptop | - | none |
| S01 | mac-hub | 127.0.0.1:53550 | none |
| S02 | mac-hub | 127.0.0.1:53568 | none |
| S02 | pc | - | none |
| S02 | laptop | - | none |
| S03 | mac-hub | 127.0.0.1:53600 | none |
| S03 | pc | - | none |
| S03 | laptop | - | none |
| S03 | mac-b | 127.0.0.1:53646 | none |
| S03 | pc-b | - | none |
| S04 | pc | - | none |
| S04 | mac-hub | 127.0.0.1:53651 | none |
| S05 | mac-hub | 127.0.0.1:53760, 127.0.0.1:53774 | none |
| S05 | pc | 127.0.0.1:53768, 127.0.0.1:53770, 127.0.0.1:53773 | none |
| S06 | pc | 127.0.0.1:53917 | none |
| S07 | mac-hub | 127.0.0.1:53941, 127.0.0.1:53967, 127.0.0.1:53979 | none |
| S07 | pc | 127.0.0.1:53970 | none |
| S07 | laptop | - | none |
| S07 | rogue | 127.0.0.1:53980 | none |
| S08 | mac-hub | 127.0.0.1:54006 | none |
| S08 | pc | - | none |
| S08 | laptop | - | none |
| S08 | mac-hub2 | 127.0.0.1:54072 | none |
| S08 | pc-victim | 127.0.0.1:54124 | none |
| S08 | laptop-rogue | - | none |
| S09 | mac-hub | 127.0.0.1:54157, 127.0.0.1:54188 | none |
| S09 | pc | 127.0.0.1:54162, 127.0.0.1:54185 | none |
| S09 | stranger | 127.0.0.1:54163 | none |
| S10 | mac-hub | 127.0.0.1:54208 | none |
| S10 | pc | - | none |

All binds were 127.0.0.1.

## Scenario detail

### S01 Pair hub and connected devices with the 6-digit code - PASS

Covers: pairing, wrong code, one attempt per window, unpair, persistence across restart

- ok: hub listens on the port we chose (loopback)
- ok: PC pairs with the Mac hub
- ok: both sides display the same-shaped 6-digit codes
- ok: hub lists the PC and the PC lists the hub
- ok: roles come from local records: the first device is the hub, the one that joined is a satellite
- ok: each side recorded the role of the other device itself (hub records PC as satellite, PC records hub as hub)
- ok: pair key stored only in the device data folder, never in notes or memory
- ok: wrong code typed on the connected device aborts pairing (code mismatch: pairing aborted (possible interception))
- ok: no peer stored after a wrong code
- ok: wrong code typed on the hub aborts pairing (connection closed)
- ok: still only one paired peer on the hub
- ok: pairing attempt with no open pairing window is refused
- ok: laptop pairs after the failed attempts
- ok: hub now has two peers
- ok: hub identity survives a crash restart
- ok: hub still knows both devices after restart
- ok: PC syncs with the restarted hub without re-pairing
- ok: PC unpair reports a local cache wipe and delivers the notice ({"removed":true,"wipe":"local","delivered":["42b7dc6aeed94d062dac424086b96ed0"]})
- ok: after unpair the PC cannot sync with the hub (unknown_peer)
- ok: the satellite cache was moved out of the working folders (not permanently deleted)
- ok: unpairing on the PC is reflected on the hub

### S02 Memory and notes sync both ways across hub + two connected devices, with conflicts - PASS

Covers: memory merge, notes sync, conflict copies, three devices via the hub, convergence

- ok: pc paired with the hub using the 6-digit code
- ok: laptop paired with the hub using the 6-digit code
- ok: first sync reports memory changed on the PC
- ok: PC and hub memory are byte-identical after one sync (converged)
- ok: all three distinct facts are present once
- ok: the newer date wins for the conflicting fact (owner, 2026-11-05)
- ok: laptop fact reached the PC via the hub
- ok: hub and PC memory converge after a second round
- ok: laptop converges too
- ok: all three devices have all three notes (incl. sub-folder) (hub-note.md,ideas/pc-note.md,laptop.txt | hub-note.md,ideas/pc-note.md,laptop.txt | hub-note.md,ideas/pc-note.md,laptop.txt)
- ok: the PC reports exactly one conflict ({"memoryChanged":false,"notesUpdated":0,"conflicts":1,"settingsApplied":0,"deletesHeld":0})
- ok: the newer edit (hub) wins on both devices
- ok: the losing PC edit is kept as a conflict copy, nothing lost
- ok: the conflict copy exists on the hub too, with the same name
- ok: a further sync is quiet (no repeated conflict, no churn) ({"memoryChanged":false,"notesUpdated":0,"conflicts":0,"settingsApplied":0,"deletesHeld":0})
- ok: a 300 KB note arrives intact on the hub

### S03 Deletes propagate (tombstones) for notes and memory facts, with Trash and mass-delete protection - PASS

Covers: note delete, memory fact delete, resurrection, tombstones, Trash restore, mass delete guard, spec-1 default without extensions

- ok: pc paired with the hub using the 6-digit code
- ok: laptop paired with the hub using the 6-digit code
- ok: set-up: PC and laptop received the notes and facts
- ok: a note deleted on the PC is gone on the hub and the laptop
- ok: a fact deleted on the PC is gone on the hub and the laptop
- ok: the kept note and fact survive everywhere
- ok: the deleted note is not destroyed: the hub has it in Trash
- ok: the deleted fact is in the hub Trash too
- ok: a note deleted on the hub disappears on the PC after sync
- ok: restoring from the hub Trash works
- ok: the restored note comes back on the PC (restore beats the old tombstone)
- ok: the PC deleting EVERYTHING is held back by the mass-delete guard (hub keeps its notes) ({"memoryChanged":false,"notesUpdated":3,"conflicts":0,"settingsApplied":0,"deletesHeld":3})
- ok: phase B: pair with extensions off
- FINDING (gap): with the default spec-1 settings (extensions off) a note deleted on the PC stays deleted
- FINDING (gap): with the default spec-1 settings a fact deleted on the PC stays deleted

### S04 Hub offline: the connected device falls back cleanly, then catches up on reconnect - PASS

Covers: hub down, hub crash, hub hangs, offline edits on both sides, reconnect merge, no partial files

- ok: pc paired with the hub using the 6-digit code
- ok: sync to a dead hub fails fast with a clear connection error (not a hang) (2 ms: ECONNREFUSED)
- ok: the failed sync did not touch lastSync
- ok: the PC can still read and write its own notes and memory while the hub is away
- ok: no half-written temp files in the PC notes folder (["a.md","pc-offline.md"])
- ok: hub process up but not listening yet: the PC still gets a clean refusal
- ok: first sync after reconnect succeeds
- ok: both sides exchanged their offline notes
- ok: note edited on both sides during the outage: one winner plus a conflict copy, nothing lost ({"memoryChanged":false,"notesUpdated":1,"conflicts":1,"settingsApplied":0,"deletesHeld":0})
- ok: memory written offline reached the hub
- ok: lastSync moved forward
- ok: both devices end with identical notes
- ok: hub that accepts and immediately closes: clean failure, quickly (read ECONNRESET)
- ok: hung hub: the PC gives up on its own within ~10 s (10058 ms: timeout)
- FINDING (gap): a hung hub is abandoned in under 5 seconds
- ok: after all the failures the PC data is intact and a normal sync still works

### S05 Game Mode on the PC pauses the PC AI; the Mac hub keeps answering the iPhone - PASS

Covers: PC Manager /v1/game_mode, /v1/game_detect, HariAI PcManagerLink, brain refuses with game_mode, mid-stream refusal, hub unaffected, PC Manager auth

- ok: pc paired with the hub using the 6-digit code
- ok: hub asks the PC what it can do (caps): brain serving, Game Mode off ({"spec":1,"role":"satellite","appVersion":"0.1.0","brainServing":true,"models":[],"brainBusy":false,"gameMode":false,"features":["memory","notes","settings","brain"]})
- ok: the iPhone is paired with both brains using their 6-digit codes
- ok: HariAI sees PC Manager through its discovery file, Game Mode off ({"active":false,"since":null,"available":true})
- ok: before Game Mode both brains answer the iPhone
- ok: GET /v1/game_detect reports the game that started ({"ok":true,"detected":true,"reason":"known-game"})
- ok: POST /v1/game_mode {active:true} turns Game Mode on ({"ok":true,"active":true,"dryRun":false,"since":"2026-11-30T22:09:54.237Z","ai":{"models":["mock-model:7b"],"voice":"ok","ollama":"running"},"browsers":{"closed":[],"kept":[],"needsChoice":null},"wind)
- ok: Game Mode unloaded the PC model and stopped HariAI voice ({"unloaded":["mock-model:7b"],"voice":[false],"closed":[],"extras":["Engage"]})
- ok: a remote request never closed any browser
- ok: GET /v1/game_mode says active
- ok: HariAI notices through its link within a couple of seconds
- ok: the PC brain refuses the iPhone with game_mode (503) ({"error":"game_mode"})
- ok: the PC model was not run while Game Mode is on
- ok: pairing a new device with the PC brain is also refused during Game Mode ({"error":"game_mode"})
- ok: the Mac hub keeps answering the iPhone while the PC games ({"token":"[mac-mock] "} {"token":"hello "} {"token":"from "} {"token":"the "} {"token":"mock "} {"token":"brain"} {"done":true} )
- ok: the Mac hub was not told about Game Mode (its model ran)
- ok: POST /v1/game_mode {active:false} turns it off ({"ok":true,"active":false,"dryRun":false,"restored":{"power":null,"ai":["mock-model:7b"],"voice":"ok","browsers":[]},"windows":{"ok":true,"steps":{}},"message":"Game Mode off. Everything is back the w)
- ok: after Game Mode the PC brain answers again ({"token":"[pc-mock] "} {"token":"hello "} {"token":"from "} {"token":"the "} {"token":"mock "} {"token":"brain"} {"done":true} )
- ok: Game Mode in the middle of a stream cuts it with a game_mode event (no hang, no done) (["[pc-mock] ","hello ","game_mode"])
- ok: the PC model was aborted by the cut
- ok: the hub still answers after the PC cut its own stream
- ok: caps now say Game Mode on, brain not serving ({"spec":1,"role":"satellite","appVersion":"0.1.0","brainServing":false,"models":[],"brainBusy":false,"gameMode":true,"features":["memory","notes","settings","brain"]})
- ok: a home-brain request to the gaming PC over sync is refused with game_mode ("brain_refused:game_mode")
- ok: the PC sync provider never ran
- ok: while it games, the PC can still ask the Mac hub over sync and gets a streamed answer ("[mac-sync-mock] hub answer over sync")
- ok: no token: 401
- ok: wrong token: 401
- ok: foreign Host header (DNS rebinding): 403
- ok: browser Origin header (CORS): 403
- ok: malformed body is rejected, state unchanged
- ok: wrong content type is rejected (415)
- FINDING (bug): HariAI core default Game Mode client looks for the discovery file PC Manager writes
- ok: PC Manager gone: HariAI reports it unavailable instead of crashing
- FINDING (gap): with PC Manager unreachable during a game, the PC AI stays paused

### S06 Home-brain request from a connected device streams from the hub (and falls back when the hub is gone) - PASS

Covers: pair with brain by 6-digit code, NDJSON streaming, cancel, concurrency limit, app closed, hub down fallback to local model

- ok: pc paired with the hub using the 6-digit code
- ok: PC asks the hub for its capabilities: brain serving, role hub ({"spec":1,"role":"hub","appVersion":"0.1.0","brainServing":true,"models":[],"brainBusy":false,"gameMode":false,"features":["memory","notes","settings","brain"]})
- ok: over sync: the answer comes from the hub model and streams token by token ({"text":"[mac-sync-mock] hub answer over sync","at":[78,271,561,772,1027]})
- ok: the hub provider ran once and the PC provider did not
- ok: cancelling mid-stream stops the hub model ({"c":"cancelled","s":{"calls":2,"aborted":1}})
- ok: a second request from the same device while one runs is refused with busy ([null,"brain_refused:busy"])
- ok: hub off: the sync-session request fails cleanly (no hang) (connect ECONNREFUSED 127.0.0.1:53903)
- ok: hub back: asking works again
- ok: a wrong code does not pair
- ok: the right code pairs and returns a device token
- ok: the code is single use
- ok: answer comes from the hub model (tagged mac-mock) ([mac-mock] hello from the mock brain)
- ok: it is a real stream: several token lines then done
- ok: tokens are spread over time (first well before last), not buffered into one write (225 ms -> 1225 ms)
- ok: the hub model ran once; the PC local model did not run
- ok: the hub lists the PC as a paired device
- ok: three abandoned streams did not leak slots: the next request is answered (not "busy") ([{"at":1178,"done":true}])
- ok: the hub model was aborted for abandoned streams
- ok: PC and iPhone stream at the same time; a third simultaneous stream gets 429 busy (200,200,429)
- ok: hub app closing: requests get app_closed (503)
- ok: hub app open again: answers resume
- ok: after the hub unpairs the PC, its token stops working (401) immediately
- ok: hub down: the request fails fast with a connection error (ECONNREFUSED after 3 ms)
- ok: fallback: the PC local model answers instead

### S07 A rogue unpaired device is refused everywhere (sync, home brain, PC Manager API, Nearby) - PASS

Covers: unknown id, garbage bytes, bad MAC, oversized frame, pair without window, brain token, brain pairing guesses, Host/Origin, Nearby PIN, DoS of pairing / connection slots

- ok: pc paired with the hub using the 6-digit code
- ok: baseline: the paired PC can sync
- ok: a hello from an unknown device id gets no answer and the connection is dropped (connection closed)
- ok: claiming the PC id without its pair key: authentication fails, no data is returned
- ok: pair-commit with no open pairing window is dropped silently
- ok: nothing from the hub leaked to any rogue socket (no bytes back)
- ok: hub is still healthy after garbage, forged and oversized traffic: paired PC syncs
- ok: hub has not gained a peer from any of it
- FINDING (bug): a stranger who connects first cannot stop the owner from pairing
- FINDING (bug): nine silent strangers cannot lock the paired PC out of sync
- ok: after the rogue sockets close the PC can sync again
- ok: brain: chat without a token is 401
- ok: brain: chat with a made-up token is 401
- ok: brain: status without a token is 401
- ok: brain: pairing when no code was started is refused
- ok: brain: a foreign Host header is refused (421)
- ok: brain: path traversal on the phone page cannot read files
- FINDING (bug): five wrong guesses by a stranger do not invalidate the owner's pairing code
- ok: a fresh code still pairs the real owner device (200)
- ok: PC Manager API: no token 401
- ok: PC Manager API: a brain device token is not a PC Manager token (401)
- ok: PC Manager API: valid token works (control)
- ok: Nearby: a stranger with no PIN is refused ({"ok":false,"code":"pin_required_or_invalid","message":"pin_required_or_invalid"})
- ok: Nearby: guessing is throttled (even the right PIN is refused after 5 wrong guesses from the same address) ({"ok":false,"code":"too_many_requests","message":"too_many_requests"})
- ok: Nearby: nothing was written to the hub Downloads

### S08 A paired device that claims to be the hub cannot wipe; only the recorded hub can, and only with the person's yes - PASS

Covers: wipe from a claimed hub, wipe from the real hub (confirm yes / no), wipe lands in Trash, satellite-to-satellite data isolation, tombstone flood from a paired satellite

- ok: PC pairs with the hub
- ok: laptop pairs with the hub
- ok: set-up: both satellites hold a cache of the hub data
- ok: hub unpairs a satellite that is not listening: a wipe is queued, not lost ({"removed":true,"wipe":"queued","delivered":[]})
- ok: the laptop sees the wipe notice at its next contact and ASKS its person ({"memoryChanged":false,"notesUpdated":0,"conflicts":0,"settingsApplied":0,"deletesHeld":0,"ended":"wipe"})
- ok: the person said no: the laptop keeps all its notes and facts
- ok: hub unpairs the PC: wipe queued
- ok: the PC asked its person, who said yes: the cache is gone from the working folders
- ok: ...but it was moved to the wipe parking folder, not destroyed (never a permanent delete)
- ok: the hub itself lost nothing
- ok: PC and laptop pair directly as two satellites
- ok: the PC recorded the laptop as a satellite
- ok: rogue satellite opens an authenticated session to the PC (it IS paired)
- ok: the PC answers "refused" to a wipe from a device it recorded as satellite, even though the person would say yes ({"t":"refused"})
- ok: the PC never even asked its person
- ok: the PC still has all its data
- ok: a wipe sent to the hub is refused ({"t":"refused"})
- ok: the hub keeps all its data
- ok: the PC reveals no notes or memory in its reply to a satellite peer ({"m":[],"mem":""})
- FINDING (bug): a satellite cannot download files from another satellite by asking for them by name
- ok: the mass-delete guard keeps the hub notes when a satellite announces deletes for ALL of them (6/6)
- FINDING (bug): a paired satellite cannot empty the hub memory with one batch of delete notices
- ok: repeated sessions from a paired satellite cannot delete most of the hub notes

### S09 Nearby file send between PC and Mac with a PIN (LocalSend protocol over HTTPS on loopback) - PASS

Covers: PIN required, wrong PIN, both directions, integrity, hostile file names, declined transfer, trusted device skips PIN, no overwrite

- ok: both receivers show a 6-digit PIN to their owner
- ok: wrong PIN: refused with pin_required_or_invalid ({"ok":false,"code":"pin_required_or_invalid","message":"pin_required_or_invalid"})
- ok: no PIN: refused ({"ok":false,"code":"pin_required_or_invalid","message":"pin_required_or_invalid"})
- ok: nothing arrived on the Mac yet
- ok: right PIN: the file is sent ({"ok":true,"sent":["hello.txt"],"skipped":[]})
- ok: the Mac received it byte for byte and its owner was asked (onIncoming saw the PC and the file name) ({"files":{"hello.txt":"f6abb1a0fb76d3828405ff7617e327065880edb0e051586acfe4cb173344054a"},"incoming":[{"from":"pc","files":["hello.txt"]}]})
- ok: 3 MB random file arrives with the same SHA-256 and no .part file left
- ok: a second file with the same name is kept separately, the first is not overwritten (big.bin,hello (1).txt,hello.txt)
- ok: hostile file names never land outside the Nearby inbox
- ok: hostile names were stored under harmless names inside the inbox
- ok: Mac -> PC works with the PC PIN ({"ok":true,"sent":["from-mac.txt"],"skipped":[]})
- ok: a declined transfer is reported as rejected and writes nothing ({"ok":false,"code":"rejected","message":"rejected"})
- ok: a trusted (paired) device sends without typing the PIN ({"ok":true,"sent":["trusted.txt"],"skipped":[]})
- ok: a stranger still needs the PIN ({"ok":false,"code":"pin_required_or_invalid","message":"pin_required_or_invalid"})
- ok: only the trusted file arrived

### S10 Settings sync (allowlist, last writer wins) and settings export/import - PASS

Covers: settings allowlist, forbidden key names, last writer wins, hostile remote settings, SettingsStore export/import, secrets never in settings

- ok: pc paired with the hub using the 6-digit code
- ok: last writer wins per key: the newer light theme (hub) replaced the PC dark theme
- ok: an allowlisted key from the PC reached the hub
- ok: a token-like key never travels, even if someone allowlists it (apiToken)
- ok: keys outside the allowlist never travel
- ok: the hub did not send back anything it should not have
- ok: the secret string appears nowhere in the hub data folder
- FINDING (bug): a paired device cannot pin a setting with a far-future timestamp or stuff it with a huge value
- FINDING (bug): a nested object value is not accepted for a plain setting
- ok: export from the PC imported on the Mac gives identical settings
- ok: import clamps a hostile file: theme/hotkey/channel/claudeMode fall back to defaults, idleMinutes capped, name truncated ({"name":"NNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNN","theme":"system","showBuiltByHari":true,"channel":"stable","firstRunDone":false,"aiModelId":"../../evil","aiFlavor":"standard","voice":false,"idleMinutes":240,"claudeEnabled":false,"claudeMode":"cli","claudeModel":"default","brain":"local","homeBrai)
- ok: unknown keys (apiKey, __proto__, constructor) are dropped and nothing is polluted
- FINDING (gap): importing a settings file cannot switch on network exposure (homeBrain, lanMode) without a confirmation
- ok: the Claude API key never appears in the exported settings (it lives in KeyVault, not settings.json)

