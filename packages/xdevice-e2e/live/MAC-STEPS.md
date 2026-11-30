<!-- Built by Hari - MIT License -->
# Live cross-device test: Mac mini steps (for the Mac builder session)

Goal: run the HariAI Mac app as the **hub** with throw-away data, reachable only on Tailscale, so the gaming PC (`pc-side.ps1 -Mode live`) can run the checklist in `CHECKLIST.md`.
Rules: local only (no push), **no Ollama**, no real notes or memory, Claude answers through the logged-in `claude -p`. Do not delete anything of Hari's; rename/move instead and say so.

What the PC side already proved on loopback (see `dry-run-output.txt`): pairing, sync, conflict, deletes, home-brain stream, stats feed, Game Mode, rogue refusal, unpair wipe, Tailscale-off. The Mac app is where the real wire gets tested, so the checks below are about the Swift side.

## Part A: build and make it safe (do these first)

All on the branch `feat/apple-integration` of HariAI (`apple/`). Put the four small patches on a throw-away branch: `git switch -c livetest/mac-hub` (local only, never push).

1. Tools: Xcode 15+, `brew install xcodegen`, Tailscale signed in to the same tailnet as the PC, Claude Code logged in (run `claude` once in Terminal and confirm it answers; `claude --help` must list `--tools` and `--append-system-prompt-file`, otherwise see `apple-integration.md` item 7).
2. `cd apple/Packages/HariAICore && swift build && swift test` (expect 96 + trash test; fix compile errors from `apple-integration.md` "Compile checklist" first, in that order).
3. **Patch 1, throw-away data folder** (`Util/AppPaths.swift`, first lines of `standard`):
   ```swift
   if let d = ProcessInfo.processInfo.environment["HARIAI_DATA_DIR"], !d.isEmpty {
       return AppPaths(root: URL(fileURLWithPath: d, isDirectory: true))
   }
   ```
   `ClaudeCLIBrain` also calls `AppPaths.standard()` for its empty working folder, so it follows automatically.
4. **Patch 2, Keychain items kept apart** (`App/AppModel.swift`, `secrets = KeychainSecretStore()`):
   ```swift
   secrets = KeychainSecretStore(service: ProcessInfo.processInfo.environment["HARIAI_KEYCHAIN_SERVICE"] ?? "com.builtbyhari.hariai")
   ```
   Without this the pair key of the test would land next to Hari's real ones.
5. **Patch 3, deletes and wipe on** (`AppModel.configureSync`, the `SyncService.Config(...)` call): add `extensions: true`. It is off by default, and without it tombstones, wipe and unpair notices do nothing (checklist 4 and 9).
6. **Patch 4, Claude is the home brain, not Ollama** (same function, the `#if os(macOS)` block): replace the `OllamaBrain(...)` provider with
   ```swift
   let provider: Brain? = ClaudeCLIBrain()   // logged-in `claude -p`, no API key, empty working folder
   ```
   (or `HubRouterFactory.macDefault(localEnabled: false)` wrapped as a `Brain` if that is how the router is exposed). `localEnabled` stays false: nothing may start Ollama.
7. Build: `cd apple && cp Config/Local.xcconfig.example Config/Local.xcconfig` (Personal Team ID), `xcodegen generate`, build the **My Mac** target in Xcode (Product > Build), do not run it from Xcode yet.
8. Commit the four patches on `livetest/mac-hub` locally (one commit, header comment kept). No push.

## Part B: stats feed wiring (needed only for checklist 6 and the Game Mode part of 7)

The Mac has `StatsManager`/`PeerStatsSubscriber`/`PeerStatsStore` (see `docs/handoff/stats-consumer.md`) but nothing in `AppModel` opens the subscription yet. Minimal wiring for the test:

- Keep one `let stats = StatsManager()` in `AppModel`.
- Add a debug action "Subscribe stats" taking `host:port` (the PC prints it: step 6 shows `PC listener ...`). It opens the same authenticated session `SyncService.sync(with:host:port:)` uses (pair key, `hello`/`auth`, `sync` transcript), then `await stats.deviceConnected(peerID, session: SecureChannelStatsSession(channel: ch, conn: conn))` and `await stats.setMode(.live)`. If `SyncService` has no public way to hand out the `SecureChannel`, add one small internal method next to `queryCaps` (it already opens a session and talks to a peer).
- Make the result visible: a `Text(StatsFormat.dockLine(stats.store.device(peerID)))` under the PC row in Settings > Devices, or at least `print(...)` on every `objectWillChange`.
- `statsfeed` `stats-sub` goes on a **new** session to the PC listener, so the PC must be reachable: the PC listens on its Tailscale IP, port 47821.

If this takes more than ~30 minutes, tell Hari and mark checklist 6 BLOCKED (do not fake it). Items 1 to 5 and 7 to 10 do not depend on it.

## Part C: start the hub on the throw-away data

```sh
# fresh throw-away folder (not in Application Support; Hari's real HariAI data is untouched)
export HARIAI_DATA_DIR="$HOME/hariai-livetest-data"      # must not exist yet, or be empty
export HARIAI_KEYCHAIN_SERVICE="com.builtbyhari.hariai.livetest"
mkdir -p "$HARIAI_DATA_DIR"
tailscale status | head -5            # Tailscale must say it is connected
tailscale ip -4                        # note this: the PC needs it
open -n "<path to>/HariAI.app" --env HARIAI_DATA_DIR="$HARIAI_DATA_DIR" --env HARIAI_KEYCHAIN_SERVICE="$HARIAI_KEYCHAIN_SERVICE"
# if `open --env` is not available (macOS < 13): run the binary directly
#   "<path to>/HariAI.app/Contents/MacOS/HariAI" &
```
If Hari's real HariAI is also installed, quit it first (one app, one port).

1. In the app: Settings > Devices > turn on **Connect my devices**. Leave "Home network mode" **off** (Tailscale only). The status line must say "Listening for your paired devices."
2. Confirm the listener is on the Tailscale address only:
   ```sh
   lsof -nP -iTCP:47821 -sTCP:LISTEN        # expect ONE line with 100.x.y.z:47821, nothing on * or 0.0.0.0
   ```
   If it shows `*:47821`, stop and tell Hari: that breaks the rule.
3. Allow the macOS firewall prompt ("accept incoming network connections") once.
4. Make sure the Mac is the **hub**: its own role is Hub (Settings, or its device name is in `hubDeviceNames`). A paired PC then shows as "Satellite" in the list.
5. Tell Hari (or the PC session) the Tailscale IP from `tailscale ip -4`. The PC script needs it (`-HubIp`).

## Part D: pairing digits (checklist 1)

1. Settings > Devices > **Show a pairing code on this device**. The Mac shows 6 digits (large). The window lasts 2 minutes and allows one attempt.
2. On the PC, the script asks for those digits: read them out or type them there.
3. The PC then shows its own 6 digits (they are identical when nobody is in the middle). A "Pair this device?" alert appears on the Mac saying `<device> entered code NNNNNN`. Compare it with the digits on the PC screen, press **Pair** only if they match.
4. Expect: the PC row appears as Satellite, the code disappears.

Then follow `CHECKLIST.md` item by item; the PC script tells you when to act. The Mac actions it will ask for are: add/edit/delete a memory line or note in the **throw-away** folder (`$HARIAI_DATA_DIR/memory.md`, `$HARIAI_DATA_DIR/notes/`), press **Sync**/**Unpair** on the PC row, subscribe stats (Part B), and quit Tailscale at the end.

Where things live on the Mac: memory `$HARIAI_DATA_DIR/memory.md`, notes `$HARIAI_DATA_DIR/notes/`, sync state and Trash `$HARIAI_DATA_DIR/sync/` (`trash/`), pair keys in Keychain service `com.builtbyhari.hariai.livetest`, log `$HARIAI_DATA_DIR/actions.log`.

## Part E: clean up (ask Hari before deleting anything)

1. Quit HariAI. `lsof -nP -iTCP:47821 -sTCP:LISTEN` must print nothing.
2. Keep `$HARIAI_DATA_DIR` until Hari has the results; then move it to the Trash (Finder), do not `rm -rf`.
3. The test Keychain items: `security find-generic-password -s com.builtbyhari.hariai.livetest` lists them; remove them only after Hari says yes (`security delete-generic-password -s com.builtbyhari.hariai.livetest`, repeat until it reports not found).
4. The four patches stay on the local branch `livetest/mac-hub`; do not merge or push them.
5. Send Hari: the filled `CHECKLIST.md` Mac column, anything that did not compile, and the output of the `lsof` lines.

## Known gaps to expect (not test failures, but write them down)

- The Swift hub keeps the PC's address only after the Mac itself syncs with an explicit host. Unpair/wipe therefore reaches the PC when the **PC** next syncs (the PC script does this); the Mac does not push to it first. That is by design in the Node and Swift code.
- The Windows `hubclient` pairs with the plain-code `POST /api/pair` of the Node brain server; the Swift hub (port 47822) only speaks commit-reveal by default. This test uses the **sync session** (port 47821, `brain-req`), which both sides speak, so the 47822 HTTP hub is not exercised here.
- Hub control endpoints (`/api/control/*`) and the home-hub 5-minute test in `home-hub.md` need `HubHost` wiring that is not done; skip them.
