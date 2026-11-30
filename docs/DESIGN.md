<!-- Built by Hari - MIT License -->
# Built by Hari: apps design (v2)

Source of truth for every build agent. Replaces v1, including its "one holistic app" section. Decided with Hari on 30 Nov 2026.
GitHub account: **builtby-hariAI**. All repos are **public**, MIT, "Built by Hari". Shared formats: [CONVENTIONS.md](CONVENTIONS.md) and the [spec](../spec/README.md).

## 1. Two apps

| App | Platforms | What it is |
|---|---|---|
| **PC Manager** | Windows 10/11 x64; macOS 13+ | A light system monitor and PC tools: live stats (CPU, GPU, RAM, temps, fans, drives, battery), tray / menu bar monitor, Game Mode (Windows), cleanup, startup apps / login items, launch pad, guides, diagnostics, "Set up by Hari" mode, old Hari's Gift migration |
| **HariAI** | Windows 10/11 x64; macOS, iOS, iPadOS; the dock screen is a small Mac window | One AI assistant: chat, push-to-talk voice, robot face, memory and notes, agent tools with undo, timers and reminders, local model (Ollama), optional Claude, device sync, home brain |

Supporting repos: `Hari-Toolkit` (setup scripts for techies, no app), `hari-app-kit` (shared pieces and this spec). Hari also has a private app of his own for his dock screen; it consumes HariAI's code and is not part of this design. Nothing from it is public.

The assistant's **name is a setting** (`aiName`, default "HariAI"). The app is "HariAI" everywhere. Repos are not renamed.

## 2. Technology rule

**Windows = Electron + Node. Apple = native Swift.** The two stacks share formats and protocols (the written spec and its fixtures), not code.

- PC Manager: Electron on Windows, a native Swift menu bar app on macOS (Sparkle updates, sensors from the ported Stats readers, MIT, credited).
- HariAI: Electron + Node on Windows; one Xcode project on Apple with one shared Swift package (`HariAICore`: brain, router, tools, memory, actions log, sync) and one adaptive SwiftUI screen (compact = dock and iPhone, regular = iPad and Mac window).
- One chat wire format everywhere: the **Anthropic Messages format**, which both Claude and Ollama speak. One client per language covers every brain.
- Guard against drift: every spec fixture runs in both the Node and the Swift test suites. A spec change is its own commit.

## 3. App shell rules (Windows, Electron)

- RAM budget: **PC Manager under 200 MB** at idle. One window; the window is **destroyed** (not just hidden) when the app goes to the tray; sensors stop while hidden; no extra renderers; nothing at sign-in. The release script measures the whole process tree and fails the release if it is over. Fallback if it cannot get there: a short Tauri spike reusing the same HTML.
- The existing HTML pages carry over, loaded per page. The PowerShell server is replaced by Node in the Electron main process. Windows-only native parts (LibreHardwareMonitor sensors, Game Mode process control) sit behind a platform interface.
- All UI text lives in locale files (`locales/en.json`); the app is translation-ready.
- macOS: the PC Manager menu bar app targets about 40 to 80 MB idle.

## 4. Platforms and minimum systems

- Windows 10/11 x64: **Setup.exe** (NSIS, per-user, no admin unless a feature needs it) and a **portable zip**.
- macOS: **.dmg** and **.zip**. PC Manager supports macOS 13+. HariAI supports new systems fully **and older macOS / iOS** with features gated by availability: Foundation Models, SpeechAnalyzer and similar are used only where present, with fallbacks otherwise.
- Signing: **Windows unsigned for v1** (SmartScreen "More info > Run anyway"; updates still work). **No Apple Developer Program, no TestFlight**: Mac friends use System Settings > Privacy & Security > "Open Anyway", and Mac permissions (microphone, Automation, Reminders) may reset on updates because the signature is ad-hoc. On Hari's own Mac a fixed free Apple Development identity keeps them. Hari's own iPhone and iPad are built from Xcode with a free Apple ID (7-day expiry).
- Friends' iPhones use a **phone web page** served by their own PC (PWA through `tailscale serve`, or LAN mode). No offline mode, no Health.

## 5. How the apps connect

```
 PC Manager --127.0.0.1 local API (token)--> HariAI      same machine
   system_stats, game_mode

 HariAI (hub) <== Tailscale, paired, encrypted ==> HariAI (satellites)
   sync: memory.md, notes, settings          home brain: satellite asks the hub's model
```

- **Same machine:** each app writes a discovery file and a token (owner-only) in its data folder and listens on 127.0.0.1 only. Each app works alone if the other is missing. See [local-api.md](../spec/local-api.md).
- **Game Mode:** PC Manager owns it. HariAI checks it before it loads a model, answers a home brain request, or downloads or installs an update. Without PC Manager, HariAI uses its own simple full-screen-game check.
- **Between devices:** Tailscale is the transport. Off by default. The listener binds to the Tailscale address only, never `0.0.0.0`. Pairing with a 6-digit code is still required (same tailnet is not trust), then X25519, HKDF-SHA256 and ChaCha20-Poly1305 on top. LAN mode for friends without Tailscale exists but is off by default. No cloud, no relay, no accounts of ours. See [sync-protocol.md](../spec/sync-protocol.md).
- **What travels:** `memory.md` (merged fact by fact), the notes folder (conflict copies, no data loss), a small allowlist of settings, and home brain requests. Never `actions.log`, tokens or models. The personality profile travels only if the owner opted in (`sync: true`).

### Device roles

- The **hub** holds the sensitive data (memory, notes, personality profile, history) and serves the home brain. Hari's hub is his Mac. For a friend, **their PC is the hub**, whatever it is.
- **Plug and play with partial setups:** any device works alone. When another paired device appears it joins as a satellite. Missing parts (no model, no Tailscale, no voice) give a friendly "add this" card, never an error. Satellites cache only what they need, and unpairing cuts a device off. See [device-roles.md](../spec/device-roles.md).
- **Home brain:** a paired device asks the hub's model to answer, streamed. Only for paired devices, only while HariAI is open on the hub (it never starts by itself), refused while Game Mode is on. See [home-brain.md](../spec/home-brain.md).
- **iPhone AI order:** home brain first, then Claude if the user typed their own key, then an on-device model later.
- **Claude on Windows:** optional, off by default, the user's own key, same as Apple.

## 6. HariAI behaviour

- **Agent, not just chat.** Tools use the names in [CONVENTIONS.md](CONVENTIONS.md), with schemas in [tools.json](../spec/tools.json): PC Manager actions, files and notes, open apps and settings, organise downloads. **No tool runs arbitrary commands.**
- **Full auto plus undo.** Every action is written to `actions.log` with an undo record. Deletes go to the Recycle Bin / Trash, never permanent. The assistant never acts while Game Mode is on. See [memory-and-actions.md](../spec/memory-and-actions.md).
- **Setup wizard.** Checks GPU and RAM, auto-picks a model, downloads it once, tests voice, fixes common problems. If it fails, a "Get help from Claude Code" button copies a prompt and a diagnostics file. Friends pick **Standard or Uncensored** in one line; Hari's own PC uses uncensored models only. Store builds keep the Uncensored choice on the PC and Mac side.
- **Runtime:** Ollama (reuse an existing install), 127.0.0.1 only, offline after the one model download.
- **Voice:** push to talk. Windows: Whisper in, Kokoro out. Apple: Apple speech and system voices. Spoken replies only after the user spoke.
- **Never on by itself.** Starts on tap, message or user launch. Nothing at sign-in. The model unloads after idle.
- **Personality:** friendly with a light roast for friends (switchable); Hari's own is no-nonsense. Hari can feed in his own **private personality profile**, built from sources he picks and approved section by section; it never goes in a repo. See [persona.md](../spec/persona.md).
- **Memory and notes:** a plain Markdown folder; Obsidian can open it.
- Optional add-ons later (not v1): AI Studio (ComfyUI), Voice Studio, Life importers.

## 7. PC Manager behaviour

- Live stats, tray / menu bar monitor, Game Mode (Windows; no fan control and no Game Mode on Mac in v1), cleanup (list first, Trash only), startup apps / login items, launch pad, guides, diagnostics.
- Local API: `system_stats` and `game_mode` only.
- **Old Hari's Gift migration:** PC Manager's Setup detects the old app (Program Files code, `HarisGift-*` tasks, `harisGift.*` storage, vault, settings), imports everything, retires the old app with a backup, and leaves the old AI data (vault, notes) in a marked folder that HariAI adopts on its first run.
- **"Set up by Hari" mode:** hidden by default; Hari turns it on when setting up a friend's PC.

## 8. Build, test, release (no GitHub Actions)

GitHub only stores code and hosts release files. **Each machine builds, tests and uploads its own files** with the same named scripts from `hari-app-kit/scripts/`:

| Step | Windows | Mac |
|---|---|---|
| Test | `test.ps1` | `test.sh` (`xcodebuild test`, spec fixtures) |
| Scan | `scan.ps1`: gitleaks and a name list | `scan.sh` |
| Build | `build.ps1 -Kind dev`, `beta` or `stable` | `build-mac.sh` |
| RAM gate | `ram-check.ps1` (PC Manager under 200 MB) | `ram-check.sh` |
| Release | `release.ps1`: test, scan, build, RAM gate, SHA-256 list, draft release and upload | `release-mac.sh`: same gates, upload to the same draft |
| Guard | git `pre-push` hook runs test and scan | same |

- Versions `1.2.3` and `1.2.3-beta.N`. **Beta** = GitHub pre-release, built by the lead agent when asked. **Stable** only when Hari says "release".
- Whoever finishes second publishes the draft. A Windows-only or Mac-only release is allowed.
- Public repos: every push is scanned for secrets and personal data. Never commit personal data, keys, voice samples, client logs, or a `persona.md`.

### Auto-update

| Platform | Mechanism |
|---|---|
| Windows | `electron-updater` from GitHub Releases (kit `packages/updater`). Quiet download, "Update ready" badge, installs on next launch, **never while Game Mode is on**. Unsigned works; pin electron-builder to the tested version and plan a later update-key task |
| macOS | Sparkle 2 with its own EdDSA key (works without a paid Apple signature); `appcast.xml` committed in the repo. **Back up the private key outside the Mac**: losing it ends updates for existing installs |
| iPhone / iPad | None. Rebuilt from Xcode for Hari. Friends use the phone web page |
| Models | Not part of app updates. A pinned model list (name, size, hash) ships with the app; downloads come from Ollama / Hugging Face on request |

Channels: **Stable** (everyone) and **Beta** (Hari and opt-in).

## 9. Download site and first run

- One "Built by Hari" site with a page per app, OS detection, first-run help (Windows "Run anyway", Mac "Open Anyway"). Files live on GitHub Releases.
- **First run:** name, theme (light, dark, accent), a 4-step tour. HariAI adds the model wizard.
- **Report a problem:** builds a report the user can read first, then opens a pre-filled GitHub issue. Nothing is sent automatically.

## 10. "Built by Hari"

Shown in About, splash, app footer, installer screens and website. Showing it in the footer and splash is a **setting** (on by default). The **code always says Built by Hari**: a one-line header in every source file where the format allows (`Built by Hari - MIT License`), LICENSE, package metadata, and the About page (not hideable).

## 11. How agents work

- One branch per package; the lead reviews and merges. Local only until the lead says push. **Few, meaningful commits.**
- A code cleanup pass is part of the work: dead code, duplicates, half-finished features, inconsistent names.
- Apps take a tagged copy of kit code into `vendor/hari-app-kit/` with a small sync script (no npm registry, no submodules); Swift takes `HariKit` as a package by tag.
- Progress is tracked on the combined project page.

## 12. Layout of the kit

```
hari-app-kit/
  spec/        formats, protocols, fixtures (this spec)
  packages/    updater, electron-builder-base, ui, local-api-base   (Node)
  swift/       HariKit: Sparkle wrapper, theme, About, i18n         (Swift)
  scripts/     test, scan, build, ram-check, release, hooks
  template/    Electron starter;  template-swift/  Swift starter
  docs/        DESIGN.md (this file), CONVENTIONS.md
```
