# Built by Hari: apps design (v1)

Decided with Hari on 30 Nov 2026 (30 questions). This is the source of truth for every build agent.
GitHub account: **builtby-hariAI**. All repos are **public**, MIT, "Built by Hari".

## Update 30 Nov (later): ONE holistic app

Hari: "one holistic HariAI app and PC Manager that works on both Mac and PC". This overrides the split below where they conflict.

- **One app named HariAI** (Windows + macOS). PC Manager is its built-in **PC** section (dashboard, sensors, Game Mode, cleanup, startup apps, launch pad, guides). The AI is built in; only the **model download** is optional, from Settings (so the first install stays small and light).
- **One repo:** once the in-flight PRs land, HariAI's code moves into the PC-Manager repo (`ai/`), and repos are renamed: old `HariAI` → `HariAI-legacy` (archived), `PC-Manager` → `HariAI` (GitHub keeps redirects). One installer, one updater, one release.
- **Primus** (Hari's private Mac voice assistant) stays private and separate. It connects only through the shared conventions (`docs/CONVENTIONS.md`) and HariAI's local API on 127.0.0.1. No Primus code or data in public repos.
- **Device sync:** opt-in, local network (or Tailscale), end-to-end encrypted, no cloud: memory.md, notes and settings between Hari's PC and Mac. Off by default.
- Local API (127.0.0.1 + per-install token) exposes `system_stats`, notes/memory and Game Mode state, so other local apps (Primus) can read them.

## Repos

| Repo | What |
|---|---|
| `PC-Manager` | The main app. Electron, Windows + macOS. Dashboard, sensors, Game Mode, cleanup, startup apps, launch pad, guides, diagnostics, phone companion, "Set up by Hari" mode, Settings > Add-ons. |
| `HariAI` | Optional add-on, installed from PC Manager > Settings > Add-ons. Local AI agent (chat + voice orb + memory + notes). |
| `Hari-Toolkit` | Hari's PC-setup scripts for techies (from the USB). The best fixes are also built into PC Manager as one-click actions. |
| `hari-app-kit` | Shared code: auto-updater, build + release pipeline (GitHub Actions), UI theme, i18n helper, "Built by Hari" branding, bug-report button. |
| `hari-app-template` | GitHub template repo: new apps start here and auto-update from day one. |

## App shell: Electron, kept light

- RAM budget: **under 200 MB at idle** on Windows and Mac. Measure on every release (CI check + manual on Hari's PC).
- One window, no hidden extra renderers. Sensors poll only while the dashboard is visible; they slow down or stop when the window is minimised or hidden. No background service unless a feature needs it (and none at sign-in).
- The existing HTML pages carry over. The PowerShell server (`server.ps1`, `server-ext.ps1`) is rewritten as Node in the Electron main process. Windows-only native pieces (LibreHardwareMonitor sensors, Game Mode process control) live behind a platform interface: `platform/win`, `platform/mac`.
- Split the 1.5 MB single page into modules that load per page (faster start, less RAM).
- Translation-ready: all UI text in `locales/en.json`.

## Platforms

- Windows 10/11 x64. Builds: **Setup.exe** (NSIS, per-user, no admin unless a feature needs it) + **portable .zip**.
- macOS: **universal** (Apple Silicon + Intel). Builds: **.dmg** + **.zip**.
- **Unsigned** on both for now. README and the download site show the first-run steps (Windows: More info > Run anyway; Mac: right-click > Open). Signing is a later decision.
- Mac PC Manager v1: live stats + storage + battery, cleanup + login items, launch pad + guides. Sensors reuse the approach/code of **exelban/stats** (Swift, MIT; check the license before shipping) as a small bundled helper binary, credited in About + licenses. No fan control and no Game Mode on Mac in v1.

## Auto-update (this app AND future apps)

- `electron-updater` from **GitHub Releases** of the public repo (no login needed).
- Downloads quietly in the background, shows an "Update ready" badge, and installs the next time the app opens. **Never during a game** (Game Mode on = no download or install).
- Channels: **Stable** (everyone) and **Beta** (Hari + opt-in in Settings).
- Releases: every merge to `main` builds a **Beta** automatically. **Stable** ships only when Hari says "release" or tags it. Semantic versions `1.2.3`.
- Add-ons (HariAI, AI Studio) update through the same mechanism, from their own repos.
- Lives in `hari-app-kit` so every future app gets it; `hari-app-template` is wired up already.
- **Migration from the old "Hari's Gift" app:** the owner installs the new Setup.exe once. It detects the old app (Program Files code, `HarisGift-*` tasks, `harisGift.*` storage, vault, settings), imports their data and settings, removes the old app (with backup), and auto-updates from then on.

## Download

- GitHub Pages site (builtby-hariai.github.io/PC-Manager): detects Windows/Mac and shows one big Download button, plus links to all files, first-run warnings explained, and "Built by Hari".
- Files are hosted on GitHub Releases.

## HariAI (add-on)

- Installed from **PC Manager > Settings > Add-ons > HariAI**. PC Manager itself stays a light, quick download.
- **Agent, not just chat.** Tools: PC Manager actions (health check, quick fixes, Game Mode, temps/sensors, crash explanations); files + notes (search, read, summarise, save notes/memories); open apps, games and settings pages, organise downloads. **No arbitrary shell commands.**
- Permission: **full auto + undo**. Every action is logged with an undo. Deletes go to the Recycle Bin/Trash, never permanent. Never runs while Game Mode is on.
- Setup: a **built-in setup wizard** (checks GPU/RAM, auto-picks a model, downloads it once, tests voice, fixes common problems). If it fails, a **"Get help from Claude Code"** button copies a ready-made prompt + a diagnostics file. The README says HariAI setup may need an AI agent's help.
- Models: **auto-picked by hardware**, switchable in Settings. At setup the friend picks **Standard or Uncensored** (one-line explanation). Hari's own PC: uncensored/abliterated only.
- Runtime: Ollama (reuse an existing install if found, e.g. Hari's G:\AI), 127.0.0.1 only, no accounts, offline after the one model download.
- Voice orb on **Windows + Mac**: push to talk, Whisper STT, Kokoro TTS; spoken replies only after the user spoke.
- Never turns on by itself. Wakes on tap/message/user start. Nothing at sign-in. Model unloads after idle.
- Memory/notes: **built-in notes + memory view** (plain Markdown folder). Obsidian is optional and can open the same folder.
- **AI Studio** (ComfyUI images/video/music) is a separate optional add-on for strong GPUs.

## Other v1 features

- **Phone companion** (iPhone dashboard + Health Shortcut push): in v1, off by default, pairs on a private network only, keys expire, phone AI chat off until enabled.
- **Report a problem** button: builds a report the user can look over, then opens a pre-filled GitHub issue. Nothing is sent automatically.
- **First run:** name, theme (light/dark/accent), a 4-step tour, then an "Add HariAI?" card.
- **"Set up by Hari" mode:** hidden by default. Hari turns it on when setting up a friend's PC; it shows his note, Before/After and the change log.
- **"Built by Hari"**: About, splash, app footer, installer screens, website. Showing it in the app footer/splash is a **setting** (on by default, Settings > Appearance > "Show Built by Hari"). The **code always says Built by Hari no matter what**: a one-line header in every source file (`Built by Hari - MIT License`), LICENSE, package metadata (author), and the About page (not hideable).

## How agents work

- One branch + PR per feature. CI runs tests on Windows + macOS. The lead reviews, then merges. Squash-merge so history stays clean: **few, meaningful commits**.
- Initial import of each repo = one clean commit of the scrubbed code (the old messy history is not carried over).
- Part of the work is a **code cleanup pass**: Hari built fast and expects mistakes. Look for dead code, duplicated modules, half-finished features, inconsistent names ("gift"), and fix them.
- Public repos: every PR runs a secrets/PII scan (gitleaks + a name list). Never commit personal data, voice samples of real people, keys or client logs.
- Progress is tracked on the combined project page (with the Main PC page).
