<!-- hari-apps-install-with-ai -->
# Install Hari Apps with your local AI

## For the human (10 seconds)

Open your local AI (the coding or automation assistant on this PC) and tell it:

> **Follow INSTALL-WITH-AI.md on this USB stick.**

That is all. It installs PC Manager and HariAI for you, only for your Windows user, with no admin password. Nothing is
downloaded from the internet. If anything looks wrong it stops and tells you instead of guessing.

---

## For the AI agent

You are helping install two Windows apps from a USB stick that Hari built. Read this whole file first, then follow it
exactly. It is short on purpose.

### What is on the stick

- `Install Hari Apps.cmd` at the stick root: the launcher entry point. Do not open it by double-click; run it with `/quiet` (below).
- `INSTALL-WITH-AI.md`: this file.
- `Hari Apps\Launcher\`: the launcher scripts. They check each installer's SHA-256 and its Ed25519 signature (the public key is inside the scripts) before running anything.
- `Hari Apps\Windows\`: the signed installers for **PC Manager** and **HariAI** (the standard build, `HariAI-Setup-<version>.exe`), plus their signed manifests (`*.yml`, `*.yml.sig`) and `SHA256SUMS.txt`.
- `Hari Apps\manifest.json`, `Hari Apps\Guides\` (offline help pages), `Hari Apps\Mac\` (not for Windows).

### The trust rule (do not bend it)

1. Only ever run the signed launcher **from this stick**: `Install Hari Apps.cmd`. Never run an installer `.exe` directly.
2. Never download a replacement installer, script or "newer version" from anywhere. Quiet mode uses the stick only and never touches the network.
3. Never disable, skip or work around the signature check. Do not pass `-AllowUnsigned`; quiet mode rejects it anyway.
4. Never edit, rename, delete or add files inside the stick's `Hari Apps\` folder, and do not edit `Install Hari Apps.cmd`. (The launcher itself writes one log file at the stick root; that is expected.)
5. No admin / "Run as administrator" / UAC / `runas`. The install is per-user and must work without it.
6. If anything fails, follow "What to do on failure" below. Do not try to fix it yourself.

### The exact command

Find the drive letter of the stick (the drive that contains `Install Hari Apps.cmd`), then run, from a normal (non-admin) terminal:

```
"<DRIVE>:\Install Hari Apps.cmd" /quiet
```

For example `"E:\Install Hari Apps.cmd" /quiet`. Wait for it to finish (it can take a minute or two; it prints its result lines at the end). It opens no windows and asks no questions.

Optional, to install just one app:

```
"<DRIVE>:\Install Hari Apps.cmd" /quiet /only pcm
"<DRIVE>:\Install Hari Apps.cmd" /quiet /only hariai
```

Equivalent from PowerShell (same behaviour):

```
powershell -NoProfile -ExecutionPolicy Bypass -File "<DRIVE>:\Hari Apps\Launcher\Launcher.ps1" -Quiet
```

Running it again is safe: apps already at the same or a newer version are skipped, and it never downgrades.

### Reading the result

It prints one line per app, then a final line and the log path, for example:

```
PC Manager: installed 0.2.0
HariAI: skipped - already installed (0.1.0), stick has 0.1.0
RESULT: OK (exit 0)
Log: E:\Hari Apps install log.txt
```

Per-app lines: `installed <version>`, `skipped - already installed ...`, `REFUSED - <reason>`, `FAILED - <reason>`.

Exit codes (also the process exit code of the `.cmd`):

| Code | Meaning |
|---|---|
| 0 | OK. Everything needed is installed or was already current. |
| 1 | An installer ran and failed. |
| 2 | Verification REFUSED: a hash or signature did not match. **Nothing was installed.** Treat the stick as untrusted. |
| 3 | Bad arguments. Re-check the command above. |
| 4 | Stick problem: `Hari Apps` folder, manifest or an installer is missing. |
| 5 | Another install is already running. Wait, then run once more. |

The log is `Hari Apps install log.txt` at the stick root (or `%LOCALAPPDATA%\HariApps\quiet-install.log` if the stick is read-only; the last line of output names the real path). Read it if the exit code is not 0.

### Confirm the apps installed

Do these checks after exit code 0 (read-only):

1. Installed versions, from the current user's uninstall list:
   ```
   Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*' | Where-Object { $_.DisplayName -match '^(PC Manager|HariAI)' } | Select-Object DisplayName, DisplayVersion
   ```
   Expect a `PC Manager <version>` entry and a `HariAI <version>` entry (or only the one you asked for with `/only`).
2. The Start menu has `PC Manager` and `HariAI` entries (`%APPDATA%\Microsoft\Windows\Start Menu\Programs`).
3. The install folders exist, normally under `%LOCALAPPDATA%\Programs\`.

Report the versions you found to the human. Do not launch the apps unless the human asks.

### What to do on failure

- **Stop.** Do not retry in a loop, do not try other flags, do not run the installer `.exe` by hand, do not copy files somewhere else, do not download anything.
- Tell the human, in plain words: which app, the `REFUSED`/`FAILED` line, the exit code, and the log path.
- Exit code 2 especially: say the stick may have been changed or damaged and should be rebuilt by Hari. Do not use it again.
- Exit code 5: it is fine to wait a minute and run the same command once more. Any other code: do not rerun.

### What NOT to do

- No administrator rights, no UAC prompts, no `runas`, no changing system or security settings.
- No editing, deleting or adding files on the stick (other than the launcher's own log at the root).
- No network downloads of any kind (installers, scripts, signatures, dependencies).
- Do not install anything other than PC Manager and HariAI from this stick.
- Do not turn off antivirus, SmartScreen or execution policy settings machine-wide. The command above already handles execution policy for its own process only.

Built by Hari - MIT License
