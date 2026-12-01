<!-- Built by Hari - MIT License -->
# Build your own assistant: zero to a renamed, running app

Built by Hari. This page takes you from an empty folder to your own assistant app, with its own name, running on your Windows PC, in one sitting. Plan about an hour. The code is in `template-assistant/`.

You will end with: a chat window, a Settings page, a memory that asks before it saves, one example tool with undo, and your own name on the app.

For the design, read [ARCHITECTURE.md](ARCHITECTURE.md). For each step in depth, use the pages linked at the end.

## What you need

- Windows 10 or 11.
- [Node.js](https://nodejs.org) 20 or newer. Check with `node --version`.
- Git, to get the code.
- Optional: Claude Code, installed separately (the `claude` command). It gives the assistant a brain. You can skip it and still use the slash commands.

## 1. Get the code (5 minutes)

```powershell
git clone https://github.com/builtby-hariAI/hari-app-kit.git
cd hari-app-kit
```

The template is in `template-assistant/`. If that folder is not on `main` yet, switch to the branch that has it.

Keep the app inside the kit folder. Its `package.json` points at the kit's own packages with `file:../packages/...`. Moving the folder out breaks those links until you change them.

## 2. Rename it before you run it (10 minutes)

Do this first. The data folder is named after the app, so renaming after you have data leaves your memories behind.

| Where | Change this | Example |
|---|---|---|
| `template-assistant/package.json` | `name`, `description`, `author` | `"name": "sparrow"` |
| `template-assistant/electron-builder.yml` | `productName` (the name people see), `appId` (a reverse domain you own) | `productName: Sparrow`, `appId: com.yourname.sparrow` |
| `template-assistant/src/main.js` | `APP_NAME` (shown in the app), `REPO` (where "Report a problem" points) | `const APP_NAME = 'Sparrow';` |
| `template-assistant/src/index.html` | `<title>` | `<title>Sparrow</title>` |
| `template-assistant/src/update-config.js` | `owner`, `repo`, `publicKey` | your release repo; key stays empty until you sign releases |
| `template-assistant/personality.example.md` | the starting personality you ship | see [MAKE-A-PERSONA.md](MAKE-A-PERSONA.md) |

Two notes:

- `REPO` in `main.js` decides which GitHub page the app allows links to. If you leave it, "Report a problem" points at the kit, not at you.
- Keep the line `Built by Hari - MIT License` in files you copy from the kit, and keep the About text. That line is the licence.

## 3. Run it (5 minutes)

```powershell
cd template-assistant
npm install
npm start
```

`npm start` first copies the kit's window code into `src/vendor/` (a folder git ignores), then opens the app. The window title should show your app name.

Type `/tools` in the box. The app lists its tools. Slash commands work with no brain at all.

## 4. Write your personality (5 minutes)

Open Settings and click **Edit my personality file**. The app copies `personality.example.md` into your data folder as `personality.md` and opens it in your editor.

Write who your assistant is and how it talks. The assistant reads this file before every answer. The app never writes to it.

Put style here. Keep private facts about yourself out of it. See [PRIVACY-LINE.md](PRIVACY-LINE.md).

## 5. Connect a brain (optional, 5 minutes)

A brain is the thing that writes the answers. The template ships with the Claude brain first.

1. Install Claude Code.
2. Run `claude` once in a terminal and log in.
3. In the app's Settings, tick **Claude (your logged-in claude app)** under "Which brains to try, in order".

The app runs your own logged-in `claude -p`. It stores no key. Without it, the app answers only slash commands and tools.

More on brains, including the local and hub stubs, in [ADD-A-BRAIN.md](ADD-A-BRAIN.md).

## 6. Check it (5 minutes)

```powershell
cd template-assistant
npm test
```

Then, before you share a build, run the licence gate on production dependencies:

```powershell
npm install --omit=dev
node ../scripts/licence-check.js .
npm install
```

The last `npm install` puts the dev tools back. See [LICENCES.md](LICENCES.md).

## 7. Find your data

The app keeps everything under Electron's per-user folder. Electron names that folder from `name` in `package.json`. With `"name": "sparrow"`, the data is in:

```
%APPDATA%\sparrow\data\
```

After the first run, check that this folder exists and holds `settings.json`. If it does not, the name is not what you expect.

| File | What it holds | Who writes it |
|---|---|---|
| `personality.md` | Your personality | You, in your editor |
| `memory.json` | Things you said yes to remembering | The app, after your yes |
| `notes.json` | Notes from the `notes` tool | The `notes` tool, undoable |
| `settings.json` | Brain order, theme, name, timeout | The Settings page |
| `logs/updater.log` | Update checks | The updater |

Delete the folder to erase the assistant. Nothing else keeps a copy.

## 8. Build an installer (optional)

```powershell
cd template-assistant
npm run dist
```

This copies the window code, then runs electron-builder for Windows. Updates stay off until you put your own public key in `src/update-config.js`. See [../docs/UPDATE-SIGNING.md](../docs/UPDATE-SIGNING.md).

## Next

- Add a tool: [ADD-A-TOOL.md](ADD-A-TOOL.md)
- Add or change a brain: [ADD-A-BRAIN.md](ADD-A-BRAIN.md)
- Write a personality: [MAKE-A-PERSONA.md](MAKE-A-PERSONA.md)
- Keep your data out of git: [PRIVACY-LINE.md](PRIVACY-LINE.md)
- Bundle a model or a font: [LICENCES.md](LICENCES.md)

## Rules the template keeps (keep them)

- The app listens only when you press and hold **Hold to talk** (or the Space bar). There is no always-on listening.
- A brain can only suggest memories and tools. A memory waits for your yes. A tool marked `confirm` waits for your yes in a native dialog.
- Every tool that changes something has an `undo`.
- The window has no Node access. It runs sandboxed, with context isolation and a strict content security policy.
