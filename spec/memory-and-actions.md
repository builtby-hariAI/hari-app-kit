<!-- Built by Hari - MIT License -->
# memory.md, notes and actions.log (spec 1)

Extends [CONVENTIONS.md](../docs/CONVENTIONS.md). Fixtures: `memory-merge.json`, `actions-log.json`, `notes-plan.json`.

## memory.md

Plain UTF-8 text, one fact per line:

```
- <fact> (source: claude|local|owner, date: YYYY-MM-DD)
```

- Line regex: `^- (.+) \(source: (claude|local|owner), date: (\d{4}-\d{2}-\d{2})\)\s*$`. The `(.+)` is greedy, so brackets inside a fact are fine.
- Lines that do not match (headings, comments, blank lines) are **other lines**. They are kept, never deleted by a merge.
- Line endings: read CRLF or LF, write LF.
- A fact is one line, 1 to 500 characters.
- `source`: `owner` = typed or approved by the user, `claude` = Claude, `local` = a local model.
- **Never store** passwords, keys, tokens, card numbers or health identifiers. Writers must refuse text that matches `(password|passwd|api[_-]?key|secret|token)\s*[:=]` (case-insensitive) or a run of 13 to 19 digits.
- Writers append. Before a bulk rewrite or a sync write, copy the old file to `memory.md.bak`.
- Memory lives on the **hub** (see [device-roles.md](device-roles.md)). Satellites hold a synced copy.

### Merging two files (sync, import)

1. Parse both files into entries and other lines.
2. Two entries are the **same fact** when their text matches after trimming, collapsing runs of spaces and lower-casing.
3. For the same fact keep one entry: newer `date` wins; on equal dates `owner` beats `claude` beats `local`; if still equal the smaller fact text wins. The winner's text is kept exactly as written.
4. Output: the other lines (unique, sorted), one blank line if there were any, then entries newest date first, ties by fact text ascending. LF endings, trailing newline, empty string if nothing.
5. Merge is symmetric: `merge(a, b) == merge(b, a)`. Both devices end up with identical bytes.
6. Known limit: there are no tombstones. A fact deleted on one device can come back from another until it is deleted on both. (A future spec 2 may add `deleted:` lines.)

Conflicting facts that are not the same text ("Lives in Paris" and "Lives in Rome") both stay, newest first, until the owner picks. The assistant may ask.

## Notes folder

- Plain `.md` and `.txt` files in a folder (Obsidian can open the same folder).
- A note path is relative, uses `/`, is at most 300 characters, has no empty, `.`, `..` or dot-prefixed part, no `\`, no drive letter, no leading `/`, no NUL.
- Symlinks and dotfiles are ignored. A note is at most 2 MiB. At most 5000 notes are listed.
- `add_note` never overwrites: if the path exists the tool writes `name (2).md`.
- Notes sync per file (see [sync-protocol.md](sync-protocol.md#notes)).

## actions.log

JSON Lines, UTF-8, one object per line, append only. Fields:

| Field | Type | Rule |
|---|---|---|
| `time` | string | ISO 8601 **with offset or Z**, e.g. `2026-11-30T13:50:00-06:00` |
| `action` | string | A tool name from [tools.json](tools.json), lower case with underscores |
| `target` | string | What it acted on (a path, an app name). Never file contents, never prompts |
| `brain` | `cloud` or `local` | Which brain asked for it |
| `dry_run` | boolean | `true` if nothing was changed |
| `result` | `ok`, `error` or `denied` | `denied` = refused by a rule (Game Mode, not on the shortcut list) |
| `undo` | object, optional | How to reverse it. `{"kind":"restore_from_trash","id":"a1b2c3d4"}`. `id` is 8 hex characters and is what `undo_action` takes |
| `undo_info` | object, optional | Written by the Swift side on an `undo_action` line: where the undone item went. `{"restored_to":"/Users/example/Documents/old.zip"}`. `restored_to` is a path string of 1 to 500 characters. Never file contents. Only on `undo_action` lines with `result` `ok` |

No other fields (`undo_info` is the only optional one besides `undo`). The log never leaves the device: it is **never synced**, never uploaded, never put in a report without the owner looking at it first.

### Rules

- Every tool call with an `effect` of `write` or `destructive` in tools.json writes one line, including refused ones (`denied`) and dry runs.
- Anything that deletes goes to the Recycle Bin or Trash. There is no permanent delete tool.
- Undo reads the log: `undo_action {action_id}` finds the line with that `undo.id`, reverses it (for example restores from the Trash), and appends a new line. The log is append only, so the original line is never edited; the new line has `"action":"undo_action"` and `target` set to the original `undo.id`, and may carry `undo_info` saying where the item went (the Windows side may omit it). An action whose id appears as the target of an `ok` undo line counts as undone.
- If an item is gone from the Trash, undo returns `result: "error"`, and says so in plain words.
- Rotate at 5 MB: rename to `actions.log.1`, keep the last 3.
