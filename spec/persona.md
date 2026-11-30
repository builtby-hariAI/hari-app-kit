<!-- Built by Hari - MIT License -->
# Persona / personality profile format (spec 1)

How an assistant's personality is stored and used. Fixture: `fixtures/persona.json` (made-up content).

## Privacy rules

- A real profile is **a private file** on the hub: `persona.md` in the app data folder. It is **never committed to any repo**, never synced, never uploaded, never put in a bug report. Only the made-up example in the fixture lives in the repo. The repo scan and `.gitignore` of every app must block `persona.md`.
- It is built **only with the owner's approval**: every section has a status, and only `approved` sections ever reach a prompt.
- Sources the owner may offer: a notes vault (for example Obsidian), exported messages, data already on the Mac, memory and chats from an AI assistant, and a short interview. Each source is read only after the owner picks it, and the raw material is not stored, only the section text the owner approved.
- The assistant's name is a setting (`aiName`, default "HariAI"), not part of the profile.

## File format

Markdown. One `# Persona` title, then `##` sections. Directly under each section heading, one **attribute line**:

```
> status: approved | source: interview | updated: 2026-11-30
```

- `status`: `approved`, `pending` or `rejected`. A section with no attribute line is `pending`.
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
2. Drop `People` when the active brain is cloud (unless the owner allowed it).
3. Join as `## <name>` blocks into the system prompt after the app's own rules. The app's safety rules (Game Mode, no shell, trash-not-delete) always come last and cannot be overridden by the persona.
4. On a satellite, the persona is added by the hub (`use_persona: true` in a home brain request). The text never leaves the hub.

## Building and editing

- **Interview:** a short Q and A (about 10 questions) that proposes section text. Each proposed section starts as `pending`.
- **Import:** a source proposes sections the same way. The owner reads each one and sets `approved` or `rejected`. Rejected text is kept as a record so it is not proposed again, unless the owner clears it.
- Editing a section by hand sets `source: manual`, `updated` to today, and keeps its status.
- "Delete my persona" removes the file after confirmation.
