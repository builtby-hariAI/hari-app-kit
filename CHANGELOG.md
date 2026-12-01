# Changelog

## 0.3.2
- usb: quiet mode for local AI agents. `Install Hari Apps.cmd /quiet [/only pcm|hariai]` (or `Launcher.ps1 -Quiet`): no window, no prompts, per-user, stick only. Every installer is hash- and signature-verified before anything runs (one failure installs nothing); apps already current are skipped; one result line per app, a short log, exit codes 0-5. The normal window is unchanged.
- usb: `INSTALL-WITH-AI.md` is copied to the stick root (what is on the stick, the trust rule, the exact command, how to read the result, what to do on failure, what not to do).
- usb: `make-usb.ps1` never copies `HariAI-Hari-Setup-*` unless `-IncludeHariBuild` is passed; it refreshes older copies of its own root files and never overwrites foreign ones.
- usb: `-LogPath` of the launcher now works (the dot-sourced core was overwriting it).
- usb: tests for argument parsing, signature refusal, skip logic, exit codes and the make-usb changes.

## 0.3.1
- setup: the Hari preset makes the Claude CLI the first, enabled brain; no preset turns on always-listening (tested).
- template-assistant: new starter personal assistant (router, Claude CLI brain, memory, tools with undo, voice stub, UI) and docs/BUILD-YOUR-OWN.md.
- template-assistant: removed the wake-word stub (no wake word, no always-on listening, ever); voice is press/hold/tap to talk only. Test asserts no wake/always-listen API.
- gates: privacy-gate and `licence-check --npm-ls` (`npm run gate`), docs/PRIVACY-AND-LICENCES.md.
- docs: ADD-A-TOOL, ADD-A-BRAIN, MAKE-A-PERSONA, PRIVACY-LINE, LICENCES. LICENCES.md says plainly what the kit does not yet have (model licence screen, notices file).
- nearby: fixed a flaky fuzz test (uniquePath). The per-case time limit used wall-clock time and tripped when the machine was loaded; it now uses CPU time. uniquePath itself was correct.

## 0.3.0
- Setup, persist, USB installer, Nearby, signed updater v2, fuzz and security fixes.
