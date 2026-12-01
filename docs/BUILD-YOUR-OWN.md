<!-- Built by Hari - MIT License -->
# Build your own assistant: rename, data, licences

For `template-assistant/`. Read its README first; this page is the checklist behind it.

## What to rename

| Where | What |
|---|---|
| `package.json` | `name`, `description`, `author` |
| `electron-builder.yml` | `productName`, `appId` (use a domain you own, reversed) |
| `src/main.js` | `APP_NAME`, `REPO` (where "Report a problem" goes) |
| `src/index.html` | `<title>` |
| `src/update-config.js` | `owner`, `repo`, `publicKey` (yours; updates stay off while the key is empty) |
| `personality.example.md` | The starting personality you ship |

Rename before real use: the data folder is named after the app, so renaming later orphans your memories.

Keep the line "Built by Hari - MIT License" on files you copy from the kit, and keep the About text. That is the licence, not a favour.

## Where your data lives

Everything is local, under Electron's per-user folder, `%APPDATA%\<name>\data\` on Windows:

| File | Contents | Written by |
|---|---|---|
| `personality.md` | Your personality, plain Markdown | You (the app only reads it) |
| `memory.json` | Things you said yes to remembering | Memory, after a confirmed yes |
| `notes.json` | Notes made by the `notes` tool | The notes tool (undoable) |
| `settings.json` | Brain order, theme, name | Settings page |
| `logs/updater.log` | Update checks | Updater |

All JSON is written crash-safe by `@builtbyhari/persist` (temp file, then rename, with a `.bak`). Delete the folder to erase the assistant. Nothing is sent anywhere by the app itself. Brains are the only things that talk out: the Claude brain runs your own `claude`, which talks to Anthropic under your own login. The stub brains do nothing until you add code.

## Safety rules the template follows (keep them)

- `claude -p` runs with `shell:false`, the prompt on stdin, an empty temporary folder as cwd, and a timeout that kills it.
- A brain can only suggest memories and tools. Memories wait for your yes. Tools marked `confirm` ask in a native dialog the web page cannot click.
- Every mutating tool has an `undo`.
- The window has no Node access: sandbox, context isolation, a strict content security policy.

## Licence rules: what you may bundle

Your app is MIT. Everything that ships inside it must be compatible and must not trap you or your users.

- **Allowed:** MIT, ISC, BSD-2/3, Apache-2.0, 0BSD, CC0, Unlicense, MPL-2.0 (unmodified), OFL fonts.
- **Do not bundle:** GPL, AGPL, LGPL (unless reviewed and listed in `scripts/licence-allow.json`), anything "non-commercial" (NC), "research only", "source available" (SSPL, BUSL), custom "no competing use" licences, or anything with no licence. No licence means all rights reserved.
- **Models count.** Speech models, wake-word models and language models have their own licences, often not MIT (non-commercial weights, "open" licences with use limits). This template bundles none. If you add one, read its licence and its training-data terms first. Prefer downloading at the user's request over shipping inside your installer, and say so in your About page.
- **Voices and faces count.** Voice clones of real people and artwork you do not own are not yours to ship.
- **Do not run copyleft tools as part of your app by linking them in.** Calling a separate program the user installed (such as `claude`) is fine; shipping its code inside yours is a different matter.

Run the gate before every release:

```powershell
cd template-assistant
npm install --omit=dev
node ../scripts/licence-check.js .
```

It walks the production dependencies and fails on GPL, AGPL, LGPL, NC, unlicensed or unknown licences. It reads package metadata only, so it does not see models or assets you drop in by hand: list those yourself in `THIRD-PARTY-NOTICES.txt`. This is a checklist, not legal advice.
