<!-- Built by Hari - MIT License -->
# Build your own assistant in 30 minutes

This folder is a small, working personal assistant for Windows. It runs on your PC, keeps its data on your PC, and talks to a "brain" you choose. You can read every file in an evening.

You get: a chat window, a Settings page, a face, a memory that asks before it saves anything, a personality you write yourself, three safe example tools with undo, and a push-to-talk button that is ready for a speech engine you pick.

## 1. Get it running (10 minutes)

You need [Node.js](https://nodejs.org) 20 or newer.

```powershell
cd template-assistant
npm install
npm start
```

`npm start` copies the kit's window code into `src/vendor/` and opens the app. Type `/tools` to see what it can do. Slash commands work even with no brain at all.

To let it chat, install Claude Code and log in once (`claude` in a terminal). The assistant then uses your own logged-in `claude`. No key is stored anywhere.

## 2. Make it yours (10 minutes)

1. **Name.** Change `APP_NAME` in `src/main.js`, `productName` and `appId` in `electron-builder.yml`, and `name` in `package.json`. Do it before you have real data (the data folder is named after the app). The full list is in [docs/BUILD-YOUR-OWN.md](../docs/BUILD-YOUR-OWN.md).
2. **Personality.** Open Settings and click "Edit my personality file". It creates `personality.md` from `personality.example.md`. It is plain Markdown. Write who your assistant is, how it talks, what it must never do. The assistant reads it before every answer. Nothing else writes to it.
3. **Face.** The `<hari-face>` in `src/index.html` has styles `minimal`, `metallic`, `pixel`, `hologram`.

## 3. What is where

| Piece | File | What it does |
|---|---|---|
| Brain router | `src/core/router.js` | Tries brains in your order, falls back to the next one |
| Claude brain | `src/core/providers/claude-cli.js` | Runs your logged-in `claude -p`, no shell, empty folder, timeout |
| Local model, Hub | `providers/local-model.js`, `providers/hub.js` | Stubs. Off until you plug in a function |
| Memory | `src/core/memory.js` | Proposes first. Saves only after you say yes |
| Tools | `src/core/tools.js`, `tools-builtin.js` | `time`, `notes` (undoable), `open_url` (asks first) |
| Voice | `src/core/voice.js` | Push-to-talk plug-in point for speech-to-text, text-to-speech, wake word |
| The glue | `src/core/assistant.js` | Slash commands, personality + memory into the prompt |
| Window | `src/index.html`, `renderer.js`, `app.css` | Chat, Settings, Hari Signature look |

## 4. Add a tool (5 minutes)

Copy `notesTool` in `src/core/tools-builtin.js`. A tool has a `name`, a `run(args)`, and two honest flags:

- `confirm: true` means the app shows a Yes/No box first. Use it for anything that leaves your computer or opens things.
- `mutating: true` means it changes something. Then you MUST write `undo(args, result)`, or the app refuses to load it. `/undo` reverses the last 20.

Register it in `buildAssistant()` in `src/main.js`.

## 5. Plug in a voice (optional)

`createVoice` in `src/main.js` takes `stt`, `tts` and `wake` objects (shapes are in `src/core/voice.js`). No speech models are bundled, on purpose. Hold the Hold-to-talk button (or Space) to speak. Before you add an engine, check its licence against the rules in [docs/BUILD-YOUR-OWN.md](../docs/BUILD-YOUR-OWN.md).

## 6. Check and ship

```powershell
npm test                                   # in this folder
node ../scripts/licence-check.js .         # after: npm install --omit=dev
npm run dist                               # builds the Windows installer
```

Updates stay off until you paste your own public key into `src/update-config.js` (see `docs/UPDATE-SIGNING.md`).

## What the assistant will not do on its own

It will not save a memory without asking, will not open a link without asking, and every change a tool makes can be undone. Keep it that way when you add things.
