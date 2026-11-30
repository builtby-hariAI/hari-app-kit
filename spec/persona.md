<!-- Built by Hari - MIT License -->
# Persona / personality profile format (spec 1)

How an assistant's personality is stored and used. Fixture: `fixtures/persona.json` (made-up content). Reconciled with the HariAI persona builder (feat/persona, `win/ai/persona/FORMAT.md`), which is the first writer of this file.

## Privacy rules

- A real profile is **a private file** on the hub: `personality.md` (older drafts: `persona.md`) in the app data folder. It is **never committed to any repo**, never uploaded, never put in a bug report. It is **not synced unless the owner opted in** (`"sync": true` in `personality.meta.json`, default false; see below). Only the made-up example in the fixture lives in the repo. The repo scan and `.gitignore` of every app must block `persona.md`.
- It is built **only with the owner's approval**: every section has a status, and only `approved` sections ever reach a prompt.
- Sources the owner may offer: a notes vault (for example Obsidian), exported messages, data already on the Mac, memory and chats from an AI assistant, and a short interview. Each source is read only after the owner picks it, and the raw material is not stored, only the section text the owner approved.
- The assistant's name is a setting (`aiName`, default "HariAI"), not part of the profile.

## Where the file lives and its sidecar

Written by the HariAI persona builder as **`personality.md`** (older drafts of this spec said `persona.md`; readers accept both, and every scan and `.gitignore` blocks both names):

| OS | Folder |
|---|---|
| Windows | `%APPDATA%\HariAI\` |
| macOS | `~/Library/Application Support/HariAI/` |
| Linux | `$XDG_DATA_HOME/HariAI/` (default `~/.local/share/HariAI/`) |

Next to it, `personality.meta.json` = `{"sync": false, "updated": "..."}` and a `.gitignore` listing both. **Sync rule (the one rule, same wording in sync-protocol.md and device-roles.md):** the profile is synced **only** when `sync` is the JSON value `true` on the sending device (the owner ticked "sync this profile"); absent, `false` or anything else means it never leaves the device. Sync code must check it before reading the file. A receiver stores a synced profile only if its own `sync` flag is true too. It travels as the optional `persona` string in `offer`/`reply` ([sync-protocol.md](sync-protocol.md#7-what-is-synced)). The `People` section follows the cloud rule below on every device. File mode 0600, atomic write (temp file, then rename).

## Builder output (what HariAI writes)

```
# Personality profile (private)
<!-- hariai-persona v1; generated YYYY-MM-DD; ... -->
Built from: notes vault, exported chat, interview

## How I talk
## What I care about
## Facts
## Do's and don'ts
```

- The builder writes **only sections the owner approved or edited**; rejected and pending drafts are never written (`save()` refuses while any is pending). So in a file that has the `<!-- hariai-persona v1` marker line, a section **without an attribute line counts as `approved`**. In a hand-made file without the marker, a missing attribute line still means `pending` (rule below).
- `## Facts`: one memory.md line each, `- <fact> (source: local|owner, date: YYYY-MM-DD)` (see [memory-and-actions.md](memory-and-actions.md)). `owner` = interview answers or the owner's own edits; `local` = derived by a local model from notes or chats. Secret-looking lines are dropped.
- `## Do's and don'ts` holds `### Do` and `### Don't` bullet lists. Those `###` lines are part of the body.
- Sources the builder reads: a notes vault, WhatsApp, iMessage (CSV or HTML) and Discord exports, plain text, and a 15-question interview. Only the owner's own chat messages are used. Text is **redacted first** (emails, phone numbers, card numbers, addresses, IBANs become `[email]`, `[phone]`, `[card]`, `[address]`, `[iban]`), chunked, then summarised by a **local** model; a non-loopback or cloud summariser is refused unless the owner explicitly allows it.
- Section names are free: the four above (builder) and the table below (hand-made) are both fine, unknown names are kept.

## File format

Markdown. One `#` title (`# Persona` in a hand-made file, `# Personality profile (private)` in the builder's; readers accept any single `#` line), then `##` sections. Directly under each section heading, one **attribute line**:

```
> status: approved | source: interview | updated: 2026-11-30
```

- `status`: `approved`, `pending` or `rejected`. A section with no attribute line is `pending`, except in a builder file (marker line above), where it is `approved`.
- `source`: lower-case word(s): `interview`, `vault`, `messages`, `claude-memory`, `mac-data`, `manual`.
- `updated`: `YYYY-MM-DD`.
- The text after the attribute line, up to the next `##`, is the section body. Plain Markdown, written in the third person or as instructions to the assistant.

Parse regexes: heading `^## (.+?)\s*$`, attribute `^> status: (approved|pending|rejected) \| source: ([a-z-]+) \| updated: (\d{4}-\d{2}-\d{2})\s*$`.

## Sections

All optional. Unknown section names are kept and treated like any other.

| Section | What goes in it |
|---|---|
| `Identity` | Who the assistant is and who it talks to |
| `Voice and tone` | How it speaks: length, directness, language |
| `Humor` | Light roast or none, topics to avoid |
| `Rules` | Do and do not, in the owner's words |
| `Interests` | Topics the owner likes, to make answers relevant |
| `Routine` | Typical day shape, for reminders and timing |
| `People` | Names the assistant should recognise. **Sensitive: never included for a cloud brain** even when approved, unless the owner turns on "share people with Claude" |
| `Boundaries` | Subjects to avoid or handle gently |

## Defaults for the two personalities

- **Friends:** friendly with a light roast; switchable in Settings.
- **Hari's own:** no-nonsense.

Defaults are tiny built-in text, not a persona file. A persona file, when present and approved, overrides them.

## How it reaches a prompt

1. Parse the file. Take sections with `status: approved`, in file order.
2. Drop `People` when the active brain is cloud (unless the owner turned on "share people with Claude"). A local brain gets it. Fixture: `persona.json` `cloud_rule`.
3. Join as `## <name>` blocks into the system prompt after the app's own rules. The app's safety rules (Game Mode, no shell, trash-not-delete) always come last and cannot be overridden by the persona.
4. On a satellite, the persona is added by the hub (`use_persona: true` in a home brain request). The text never leaves the hub.

## Building and editing

- **Interview:** a short Q and A (about 10 questions) that proposes section text. Each proposed section starts as `pending`.
- **Import:** a source proposes sections the same way. The owner reads each one and sets `approved` or `rejected`. Rejected text is kept as a record so it is not proposed again, unless the owner clears it.
- Editing a section by hand sets `source: manual`, `updated` to today, and keeps its status.
- "Delete my persona" removes the file after confirmation.
