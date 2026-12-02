# Hari Apps USB stick (Built by Hari - MIT License)

`scripts/make-usb.ps1` builds the stick: a `Hari Apps\` folder plus, at the root, `New PC - Click me.cmd` (any PC) and one `Click me - <Name>'s PC.cmd` per `-Profile` whose JSON has `"oneClick": true`. Pass the folders that hold
your built installers and guides as parameters (`-PcmDist`, `-HariAiDist`, `-PcmGuides`, `-HariAiGuides`, `-IconFile`);
there are no machine-specific defaults.

## One click (the Click me files)

Double-click a Click me file and the whole job runs, with a small calm progress window (not full screen, not topmost) and the single
Windows prompts the job needs:

1. Detect the old Hari's Gift (`legacy\harisgift-inventory.json` lists exactly what it installed) and close only its own parts, matched by command line.
2. Save a verified copy of the person's data (settings, history, notes and memory, phone pairing, logs) to `Documents\Hari's Gift backup <date>\` with a `README.txt`, plus `%LOCALAPPDATA%\HariApps\legacy-import.json`, a pointer the PC Manager first-launch import can read (the backup mirrors the old layout).
3. Install or update PC Manager and HariAI from the stick (installers verified on private copies first; a refusal changes nothing).
4. Remove the old app: shortcuts, startup entries, old code folders, background tasks, Program Files / ProgramData folders, the phone firewall rule. The admin-only parts run in ONE elevated step: `legacy\Remove-HarisGift-Elevated.ps1`, whose SHA-256 is pinned in `manifest.json`, is checked on a private copy and passed in memory (`-EncodedCommand`) after a header that pins `PSModulePath` and imports the system modules by absolute path; it can only remove names from a fixed list.
5. PC Manager's `--setup-sensors` (its own prompt), centre the icons, open both apps on their welcome screens (`welcome.json` carries the profile name; the any-PC file leaves the name for the welcome to ask).

A PC with no old app sees one Windows prompt (sensors); a PC with the old app's admin parts sees two. If anything fails it stops safely and the PC always keeps a working app
(exit 8: backup failed, nothing changed; exit 9: new apps work, part of the old app is left; run the same file again). `/dryrun` prints the full plan and changes nothing; `/quiet` runs without a window.
The per-person file stops with exit 7 on any other computer (unless `/force`). Tests: `test/oneclick.test.ps1` (fake legacy tree, fake tasks/processes/elevation, throw-away HKCU key; never the real PC).
## Trust: the stick itself is the trust root

The launcher scripts (`Launcher.ps1`, `HariApps.Core.ps1`) that check the Ed25519 signature of each installer live ON the
stick, and the public key they check against is embedded in them. Anyone who can write to the stick can change those
scripts. So:

- Only use a stick you made yourself, and keep it with you. A stick you did not make is not trusted, however it looks.
- Do not lend it out and then use it again without rebuilding it.
- Rebuild the stick from this repo if you are unsure (`make-usb.ps1` only adds files; it never deletes anything on the stick).

The root `.cmd` starts Windows PowerShell by its full path
(`%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe`), so a `powershell.exe` placed next to it is never run.

## Install with a local AI agent (quiet mode)

`"New PC - Click me.cmd" /quiet` runs the one-click flow without a window; the older install-only picker is `Launcher.ps1 -Quiet` (which installs PC Manager and HariAI with no window and no prompts), so a
local AI agent can do it. `INSTALL-WITH-AI.md` is copied to the stick root by `make-usb.ps1`; it tells the agent what to run and what
never to do. The human only says: "Follow INSTALL-WITH-AI.md on this USB stick."

```
"E:\New PC - Click me.cmd" /quiet               the whole one-click flow
"E:\New PC - Click me.cmd" /quiet /dryrun        print the plan, change nothing
```

- Per-user, no admin. Uses only what is on the stick; it never touches the network. After a successful install it opens the installed apps (unless `/noopen`).
- Every installer is verified (SHA-256 and the Ed25519 signature) BEFORE anything runs. One mismatch means nothing is installed.
  `-AllowUnsigned` is rejected in quiet mode.
- Apps already at the same or a newer version are skipped (never a downgrade). Running it twice is safe.
- Output is one line per app plus `RESULT: OK (exit 0)` and the log path. The log is `Hari Apps install log.txt` at the stick root
  (or `%LOCALAPPDATA%\HariApps\quiet-install.log` if the stick is read-only).
- Exit codes: 0 ok, 1 an installer failed, 2 verification refused, 3 bad arguments, 4 stick problem or app not on the stick,
  5 another install is running, 6 launcher error (unexpected, or PowerShell 7), 7 per-person setup on the wrong PC,
  8 the backup failed (nothing changed), 9 installed but part of the old app is still there.
- `/dryrun` verifies and prints the plan only. `/nosensors`, `/noopen`, `/nocenter` skip the after-install steps (PC Manager sensors with one Windows approval the human clicks, centred desktop icons, open both apps).
- `-Profile <json>` on `make-usb.ps1` adds `Click me - <Name>'s PC.cmd` when the profile has `"oneClick": true` (else the older `Install for <Name>.cmd`); it only runs on the profile's computer unless `/force`. Profile files are data on the stick; no name is in the scripts.
- Installers are copied to `%LOCALAPPDATA%\Temp\HariApps\<guid>` (current user only), verified there and run from there. Windows PowerShell 5.1 only: `%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe`.
- With no arguments the Click me file opens the one-click progress window.

## Which HariAI goes on the stick

`make-usb.ps1` copies the friend build (`HariAI-Setup-<ver>.exe`). Hari's own flavour (`HariAI-Hari-Setup-<ver>.exe`) is ignored unless you
pass `-IncludeHariBuild`; even then it is only kept in `Hari Apps\Hari's own build\` (with a README), and the launcher, manifest and SHA256SUMS never mention it. Re-running `make-usb.ps1` on an
existing stick refreshes the root `.cmd` files and `INSTALL-WITH-AI.md` only when they are older copies of ours; anything else at the root is left alone.
