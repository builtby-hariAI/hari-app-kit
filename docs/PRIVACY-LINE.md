<!-- Built by Hari - MIT License -->
# The privacy line: your data and the kit

Built by Hari. The kit is public code. Your assistant holds your life. This page draws the line between the two, and says what never goes into git.

## Two sides of the line

**The kit (public, committed).** The code, the template, the docs, the test fixtures, and `personality.example.md`. Everything here is for anyone to read. Fixtures use invented data only. The example personality uses a placeholder name.

**You (private, never committed).** Anything that describes you or the people you know:

- Your `personality.md`, once it holds facts about you (style is fine; see [MAKE-A-PERSONA.md](MAKE-A-PERSONA.md)).
- `memory.json`: the things you said yes to remembering.
- `notes.json`: your notes.
- `settings.json`: it holds your assistant's name and your settings.
- `logs/`: update and error logs.
- Keys and secrets: the update signing key, `.env` files, tokens, passwords.
- Recordings, transcripts and screenshots of you or others.
- Your Claude Code login. It lives in Claude Code, not in the app, and it never goes in the repo.

The app keeps the first five under `%APPDATA%\<name>\data\`, outside the repo. The line holds as long as nobody copies them back in.

## What never goes into git

Do not commit any of these, in the kit or in your own fork:

- `data/` folders, and any copy of `memory.json`, `notes.json`, `settings.json` or `personality.md` with your facts.
- `*.key`, `*.pem`, `.env`, and any file with a token in it. The update private key from `scripts/gen-update-key.js` is written outside git on purpose. The script refuses a folder inside a git work tree.
- Logs and screenshots.
- Real names, emails, phone numbers, addresses, account numbers, or photos in fixtures or docs.

The template's `.gitignore` covers only `node_modules/` and `src/vendor/` today. In your own fork, add the rest. A good start:

```
data/
personality.md
memory.json
notes.json
settings.json
*.key
*.pem
.env
logs/
```

## Before every push

- Search your diff for your own name, your email, and any account number. Search the whole repo, not just the new lines.
- Check that every test fixture is invented.
- Check that `personality.example.md` still has the placeholder name.
- Run `npm test` in `template-assistant/`.

If something private was committed, deleting it in a new commit is not enough. It stays in history. Rewrite the history, and rotate any key or token that was in it.

## What leaves the PC

The app sends nothing by itself. These do:

| What | When | What is sent |
|---|---|---|
| Claude brain | When it is on and a message needs an answer | The prompt: your message, your personality, your saved memories, and the tool names. Your `claude` sends it to Anthropic under your own login |
| Hub brain | When you plug one in and it is on | Whatever your `send` function sends. Keep it on a network you control |
| Updater | Only when the app is packaged and has your public key | A check against your release repo |
| `open_url` tool | Only after you say Yes | Opens the link in your browser |

If you add a tool or a brain, add a row here. A tool that sends anything must be level 2 and must ask first. See [ADD-A-TOOL.md](ADD-A-TOOL.md).

## Your own data, your own rules

- Your data stays on the PC until you copy it. Delete the `data/` folder to erase the assistant.
- Memories are proposals until you say yes. Never make a tool save memories without asking.
- Do not ship a build with your data inside. Installers carry code. Data lives in the user's `%APPDATA%` folder.
- Tell the people in your notes what you keep about them, if you keep anything.

## Checklist

- [ ] Your facts are in your data folder, not in the repo.
- [ ] `.gitignore` in your fork lists the private files above.
- [ ] Fixtures and examples are invented.
- [ ] You know what leaves the PC, and the table above is up to date.
