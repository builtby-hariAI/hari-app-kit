# Changelog

## 0.3.2
- usb: quiet mode for local AI agents. `Install Hari Apps.cmd /quiet [/only pcm|hariai]` (or `Launcher.ps1 -Quiet`): no window, no prompts, per-user, stick only. Every installer is hash- and signature-verified before anything runs (one failure installs nothing); apps already current are skipped; one result line per app, a short log, exit codes 0-5. The normal window is unchanged.
- usb: `INSTALL-WITH-AI.md` is copied to the stick root (what is on the stick, the trust rule, the exact command, how to read the result, what to do on failure, what not to do).
- usb: `make-usb.ps1` never copies `HariAI-Hari-Setup-*` unless `-IncludeHariBuild` is passed; it refreshes older copies of its own root files and never overwrites foreign ones.
- usb: `-LogPath` of the launcher now works (the dot-sourced core was overwriting it).
- usb: tests for argument parsing, signature refusal, skip logic, exit codes and the make-usb changes.
- usb (security review): the launcher no longer needs `-StickRoot` (it is computed in the body; Windows PowerShell 5.1 leaves `$PSScriptRoot` empty in param defaults, which broke `/quiet` and double-click). The signed manifest is read once and parsed from the verified bytes. Each installer is copied to a fresh current-user-only folder under `%LOCALAPPDATA%\Temp\HariApps\<guid>`, verified there (sha256 + sha512) and run from there, then deleted. `/quiet /dryrun` verifies and prints the plan, installing nothing; other window-only switches are rejected (exit 3). "Installed" now means our own per-user uninstall key (appId GUID) + publisher, not just a display name (Huawei PC Manager no longer collides); an unreadable version is flagged, not silently installed over. Unexpected errors are exit 6 (new), PowerShell 7 is refused, `-StickRoot E:\` works, version numbers of any size compare. Manifest names and ids are stripped of control characters and capped before printing. `INSTALL-WITH-AI.md` says plainly that it, the `.cmd` and the launcher scripts are unsigned, carries the hard rules for the human's prompt and the UAC rule. The package test script uses a glob (Node 24).
- usb (Hari's choices): after a successful install, PC Manager sensors (`--setup-sensors`, one Windows approval, waits up to 3 minutes, skipped or failed is never an install failure; `/nosensors`), the PC Manager and HariAI desktop icons are centred on the primary screen through the desktop IFolderView (only those two icons; `/nocenter`), and the installed apps are opened normally (`/noopen`). `make-usb -IncludeHariBuild` keeps Hari's build in `Hari Apps\Hari's own build\` with a README, never in the manifest, SHA256SUMS or launcher.
- usb: per-person setups. `make-usb -Profile <json>` (repeatable; `{"name","computerName"}`) writes `Hari Apps\profiles\<name>.json` and a root `Install for <Name>.cmd` that stops with exit 7 on any other PC unless `/force`, and writes `%LOCALAPPDATA%\HariApps\welcome.json` for the apps' welcome. `Install Hari Apps.cmd` stays the any-PC setup.

## 0.3.1
- setup: the Hari preset makes the Claude CLI the first, enabled brain; no preset turns on always-listening (tested).
- template-assistant: new starter personal assistant (router, Claude CLI brain, memory, tools with undo, voice stub, UI) and docs/BUILD-YOUR-OWN.md.
- template-assistant: removed the wake-word stub (no wake word, no always-on listening, ever); voice is press/hold/tap to talk only. Test asserts no wake/always-listen API.
- gates: privacy-gate and `licence-check --npm-ls` (`npm run gate`), docs/PRIVACY-AND-LICENCES.md.
- docs: ADD-A-TOOL, ADD-A-BRAIN, MAKE-A-PERSONA, PRIVACY-LINE, LICENCES. LICENCES.md says plainly what the kit does not yet have (model licence screen, notices file).
- nearby: fixed a flaky fuzz test (uniquePath). The per-case time limit used wall-clock time and tripped when the machine was loaded; it now uses CPU time. uniquePath itself was correct.

## 0.3.0
- Setup, persist, USB installer, Nearby, signed updater v2, fuzz and security fixes.
