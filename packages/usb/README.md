# Hari Apps USB stick (Built by Hari - MIT License)

`scripts/make-usb.ps1` builds the stick (`Install Hari Apps.cmd` plus a `Hari Apps\` folder). Pass the folders that hold
your built installers and guides as parameters (`-PcmDist`, `-HariAiDist`, `-PcmGuides`, `-HariAiGuides`, `-IconFile`);
there are no machine-specific defaults.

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

`Install Hari Apps.cmd /quiet` (or `Launcher.ps1 -Quiet`) installs PC Manager and HariAI with no window and no prompts, so a
local AI agent can do it. `INSTALL-WITH-AI.md` is copied to the stick root by `make-usb.ps1`; it tells the agent what to run and what
never to do. The human only says: "Follow INSTALL-WITH-AI.md on this USB stick."

```
"E:\Install Hari Apps.cmd" /quiet                 both apps
"E:\Install Hari Apps.cmd" /quiet /only pcm       just PC Manager (or /only hariai)
```

- Per-user, no admin. Uses only what is on the stick; it never touches the network. After a successful install it opens the installed apps (unless `/noopen`).
- Every installer is verified (SHA-256 and the Ed25519 signature) BEFORE anything runs. One mismatch means nothing is installed.
  `-AllowUnsigned` is rejected in quiet mode.
- Apps already at the same or a newer version are skipped (never a downgrade). Running it twice is safe.
- Output is one line per app plus `RESULT: OK (exit 0)` and the log path. The log is `Hari Apps install log.txt` at the stick root
  (or `%LOCALAPPDATA%\HariApps\quiet-install.log` if the stick is read-only).
- Exit codes: 0 ok, 1 an installer failed, 2 verification refused, 3 bad arguments, 4 stick problem or app not on the stick,
  5 another install is running, 6 launcher error (unexpected, or PowerShell 7), 7 per-person setup on the wrong PC.
- `/dryrun` verifies and prints the plan only. `/nosensors`, `/noopen`, `/nocenter` skip the after-install steps (PC Manager sensors with one Windows approval the human clicks, centred desktop icons, open both apps).
- `-Profile <json>` (repeatable) on `make-usb.ps1` adds `Install for <Name>.cmd` (only runs on the profile's computer unless `/force`). Profile files are data on the stick; no name is in the scripts.
- Installers are copied to `%LOCALAPPDATA%\Temp\HariApps\<guid>` (current user only), verified there and run from there. Windows PowerShell 5.1 only: `%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe`.
- With no arguments the normal window opens, unchanged.

## Which HariAI goes on the stick

`make-usb.ps1` copies the friend build (`HariAI-Setup-<ver>.exe`). Hari's own flavour (`HariAI-Hari-Setup-<ver>.exe`) is ignored unless you
pass `-IncludeHariBuild`; even then it is only kept in `Hari Apps\Hari's own build\` (with a README), and the launcher, manifest and SHA256SUMS never mention it. Re-running `make-usb.ps1` on an
existing stick refreshes the root `.cmd` and `INSTALL-WITH-AI.md` only when they are older copies of ours; anything else at the root is left alone.
