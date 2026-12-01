# Changelog

## 0.3.1
- setup: the Hari preset makes the Claude CLI the first, enabled brain; no preset turns on always-listening (tested).
- template-assistant: new starter personal assistant (router, Claude CLI brain, memory, tools with undo, voice stub, UI) and docs/BUILD-YOUR-OWN.md.
- nearby: fixed a flaky fuzz test (uniquePath). The per-case time limit used wall-clock time and tripped when the machine was loaded; it now uses CPU time. uniquePath itself was correct.

## 0.3.0
- Setup, persist, USB installer, Nearby, signed updater v2, fuzz and security fixes.
