<!-- Built by Hari - MIT License -->
# Live cross-device test checklist (item 16): gaming PC (connected device) + Mac mini (hub) over Tailscale

Throw-away data only. PC side: `live\pc-side.ps1 -Mode live -HubIp <Mac Tailscale IP>`. Mac side: `MAC-STEPS.md`. The PC script walks these steps in order, checks its own side automatically (PASS/FAIL) and asks you to confirm what only the Mac screen shows (LOOK lines). The step numbers match the script and `dry-run-output.txt` (the same flow run on loopback with a simulated Mac: 48 checks pass).

Legend: **PC** = what the script checks by itself. **Mac** = what you look at. Fill the last column: PASS / FAIL / BLOCKED + a note.

## Before you start (step 0)

| What to do | Expected | Where to look | Result |
|---|---|---|---|
| Tailscale connected on PC and Mac, same tailnet. Run the PC script; it prints the PC's Tailscale IP | PC prints `100.x.y.z`; the Mac IP you type is also 100.64.0.0/10 (the script refuses any LAN address) | PC console; Mac `tailscale ip -4` | |
| PC listener starts | PC: "bound to this PC's Tailscale IP only", role satellite, empty data | PC console; `Get-NetTCPConnection -State Listen -LocalPort 47821` shows only the 100.x address | |
| Mac hub listens | Mac status "Listening for your paired devices"; `lsof -nP -iTCP:47821 -sTCP:LISTEN` shows only `100.x.y.z:47821`, nothing on `*` | Mac Terminal, Settings > Devices | |

## 1. Pair with the 6-digit commit-reveal flow (both screens)

| What to do | Expected | Where to look | Result |
|---|---|---|---|
| Mac: Devices on, "Show a pairing code on this device" | Mac shows 6 digits, window 2 min | Mac Settings > Devices | |
| PC: type the Mac's digits when asked | PC then shows its OWN 6 digits | PC console `*** This PC shows ... ***` | |
| Mac: alert "Pair this device?" shows the digits the PC side typed; compare with PC screen; press Pair | Identical digits on both screens; Mac lists the PC as Satellite; PC records the Mac as hub; code disappears (one attempt per window) | Mac alert + device row; PC `[PASS] exactly one paired device, recorded as hub` | |
| Optional: open a new window on the Mac and type WRONG digits on the PC | Pairing refused ("code did not match"), no device added on either side | Mac status line; PC error | |

## 2. Memory and notes sync both ways

| What to do | Expected | Where to look | Result |
|---|---|---|---|
| Mac: add memory line `LIVETEST mac fact: the Mac mini likes oat milk`; create note `from-mac.md` (script prompts). PC seeds a teal fact and notes `from-pc.md`, `shared.md`, `delete-me.md` | After the PC syncs: the PC has the oat-milk fact and `from-mac.md`; after the Mac "Sync" press the Mac has the teal fact and all three PC notes | PC `memory.md` / `notes/` in the data folder; Mac `$HARIAI_DATA_DIR/memory.md`, `notes/` | |

## 3. Conflict

| What to do | Expected | Where to look | Result |
|---|---|---|---|
| Edit `shared.md` on the PC (script does) and on the Mac (text `...edited on the MAC`) **without syncing in between**, then sync | One version is kept as `shared.md`, the other as `shared (conflict <device> <time>).md` on BOTH devices; the two texts are both still present, nothing lost | PC notes folder; Mac notes folder | |

## 4. Delete (both directions)

| What to do | Expected | Where to look | Result |
|---|---|---|---|
| PC deletes `delete-me.md` and the fact `LIVETEST fact to delete later` through the sync service; sync | Both vanish on the Mac and do not come back at the next sync; the Mac keeps them in its sync Trash | Mac `notes/`, `sync/trash/`, `memory.md` | |
| Mac creates `mac-delete.md`, PC syncs it in; Mac then moves it to the Trash in Finder and syncs | The note disappears on the PC too (sits in the PC sync Trash), no resurrection | PC `notes/` and `data\sync\trash` | |

## 5. Home-brain chat from the PC, streamed from the Mac (Claude via `claude -p`)

| What to do | Expected | Where to look | Result |
|---|---|---|---|
| Mac signed in to Claude Code; the script asks "capital of France" over the sync session | The answer streams in pieces (first piece within a few seconds), mentions Paris | PC console (tokens printed as they arrive, piece count and timings) | |
| Right after the answer, on the Mac: `ps aux \| grep -i "claude\|ollama"` | A `claude -p` process ran; no Ollama process at all | Mac Terminal | |
| Check the prompt was not logged | The question text is not in `actions.log` | Mac `$HARIAI_DATA_DIR/actions.log` | |

## 6. PC stats feed visible on the Mac (StatsFeed store)

| What to do | Expected | Where to look | Result |
|---|---|---|---|
| Mac: start the stats subscription to the PC address the script prints (MAC-STEPS part B), mode live | PC logs `stats subscription from <mac>` then a snapshot about every 5 s (cpu, temp, gpu, ram) | PC console `[pc] sent stats #n` | |
| Compare numbers | The Mac's PC row shows link `live` and CPU/GPU/RAM equal to the PC's last `[pc] sent stats` line (within one snapshot). Unknown values show "—", never 0. No process or window names anywhere | Mac `PeerStatsStore.device(<pc id>)` / dock line | |
| If part B is not wired yet | Mark BLOCKED (do not fake it) | | |

## 7. Game Mode on the PC pauses only the local AI

| What to do | Expected | Where to look | Result |
|---|---|---|---|
| Script turns Game Mode on (fake PC Manager) or you turn it on in the real one (`-RealPcManager`) | PC: Game Mode on, the PC's LOCAL AI refuses ("paused"); asking the Mac still answers (Claude does not use this GPU); the PC tells the hub `gameMode: true` in caps | PC console `[PASS]` lines | |
| Look at the Mac | With the stats subscription from step 6 still running, the PC row shows game mode on; the Mac itself keeps answering normally | Mac StatsFeed store field `gameMode`, chat on the Mac | |
| Turn Game Mode off | Local AI answers again | PC console | |

## 8. A rogue device is refused

| What to do | Expected | Where to look | Result |
|---|---|---|---|
| Script runs a second, unpaired identity from this PC: (a) pair with no window open, (b) sync with a made-up key against the Mac, (c) the same against the PC listener | All three refused; the rogue gets no memory or notes; the PC still has exactly one paired device | PC console `[PASS] (a)(b)(c)` | |
| Look at the Mac | Device list unchanged, no pairing prompt, memory and notes unchanged | Mac Settings > Devices | |
| Optional: from the Mac's `curl http://<mac ip>:47821` or any other tailnet device | Connection may open but nothing useful comes back; no data | Mac Terminal | |

Note: the rogue shares this PC's tailnet address, which is the point: the network is not the trust boundary, the pair key is.

## 9. Unpair wipes the PC cache to the Trash

| What to do | Expected | Where to look | Result |
|---|---|---|---|
| Mac: Unpair on the PC row. Script then syncs so the pending wipe reaches the PC; answer **y** to the wipe prompt | PC memory.md and notes leave the data folder; the PC no longer lists the Mac | PC data folder (`memory.md`, `notes\` empty) | |
| Look for the files | They are in the Windows **Recycle Bin** (original location = the throw-away folder), not deleted | Recycle Bin, sort by Original Location | |
| Mac | The PC row is gone | Mac Settings > Devices | |

## 10. Tailscale off means no listener

| What to do | Expected | Where to look | Result |
|---|---|---|---|
| PC: tray icon > Disconnect (or `tailscale down`) when the script asks | Starting the listener is refused (`tailscale_not_running`/unavailable); nothing listens on the old 100.x:47821 | PC console; `Get-NetTCPConnection -State Listen -LocalPort 47821` empty | |
| Mac: quit Tailscale (menu bar), toggle Devices off/on in the app | App says it cannot listen; `lsof -nP -iTCP:47821 -sTCP:LISTEN` prints nothing; never a fallback to another address | Mac status line + Terminal | |
| Turn Tailscale back on | Listener can start again on the new/same 100.x address only | | |

## After the run

- PC: results are in `<data folder>\live-transcript.txt` and `live-results.json`; the script offers to delete the folder (type DELETE, Enter keeps it) and confirms nothing still listens.
- Mac: follow `MAC-STEPS.md` part E (ask before deleting; Trash, not `rm`).
- Note any FAIL with the transcript line. Known product findings from the loopback suite (not new): `packages/xdevice-e2e/reports/xdevice-report.md` (pairing-window DoS, 8 idle sockets block sync for ~10 s, fail-open Game Mode link, etc.).
