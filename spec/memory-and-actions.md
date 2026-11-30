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
- A fact is one line, 1 to 500 **characters**. In this whole spec "character" and every length limit mean **Unicode scalar values (code points)**. Not UTF-16 units (JavaScript `.length`) and not grapheme clusters (Swift `.count`). JSON Schema `maxLength` counts code points too, so all three agree. Byte limits are always stated as bytes.
- `date` is checked by **shape only** (`YYYY-MM-DD`, four digits, two, two). `2026-02-30` is accepted. A reader must not reject it with a strict calendar parser; it sorts as a string.
- `source`: `owner` = typed or approved by the user, `claude` = Claude, `local` = a local model.
- **Never store** passwords, keys, tokens, card numbers or health identifiers. Writers must refuse a fact that matches either of these (case-insensitive for the first, ASCII only):
  - `(password|passwd|api[_-]?key|secret|token)[ \t]*[:=]`
  - `\d(?:[ -]?\d){12,}`: **13 or more digits in a row**, where a single space or hyphen between digits does not break the run. There is no word boundary and no upper limit, so `ref abc1234567890123456`, `4111 1111 1111 1111`, `4111-1111-1111-1111` and a 20-digit number are all refused, while `call 123456789012` (12 digits) is fine. This also refuses a 13-digit millisecond timestamp. That is intended.
- Writers append. Before a bulk rewrite or a sync write, copy the old file to `memory.md.bak`.
- Memory lives on the **hub** (see [device-roles.md](device-roles.md)). Satellites hold a synced copy.

### Merging two files (sync, import)

1. Parse both files into entries and other lines.
2. Two entries are the **same fact** when their text matches after: trimming U+0020 and U+0009 from both ends, collapsing every run of U+0020 and U+0009 to one U+0020, and lower-casing with the Unicode default full case mapping (no locale). **Only space and tab** are touched: a no-break space (U+00A0) or any other Unicode space is an ordinary character, so `a<NBSP>b` and `a b` are two facts.
3. For the same fact keep one entry: newer `date` wins; on equal dates `owner` beats `claude` beats `local`; if still equal the smaller fact text wins. The winner's text is kept exactly as written.
4. Output: the other lines (unique, sorted), one blank line if there were any, then entries newest date first, ties by fact text ascending. LF endings, trailing newline, empty string if nothing.

**Comparison rule for every "smaller", "ascending", "sorted" and "larger" in this spec: compare the UTF-8 bytes of the two strings, byte by byte (this equals Unicode code point order).** Not UTF-16 order (JavaScript default `sort()`), not the locale, not Swift's canonical `String <`. Example: U+FF5E sorts **before** U+1F600 in UTF-8 and code point order, but after it in UTF-16. Dates (`YYYY-MM-DD`) are ASCII, so any order agrees. Fixture: `memory-merge.json`.
5. Merge is symmetric: `merge(a, b) == merge(b, a)`. Both devices end up with identical bytes.
6. Known limit: there are no tombstones. A fact deleted on one device can come back from another until it is deleted on both. (A future spec 2 may add `deleted:` lines.)

Conflicting facts that are not the same text ("Lives in Paris" and "Lives in Rome") both stay, newest first, until the owner picks. The assistant may ask.

## Notes folder

- Plain `.md` and `.txt` files in a folder (Obsidian can open the same folder).
- A note path is the **safe path** (normative; the `tools.json` pattern is only a first filter): relative, `/` separators, 1 to 300 code points, in Unicode **NFC** (a sender normalises; a non-NFC path is refused), no empty, `.`, `..` or dot-prefixed part, no leading `/`, none of `\ : * ? " < > |` or a control character (so no drive letter), no part that ends in a dot or a space, no Windows device name (`CON PRN AUX NUL COM0-9 LPT0-9`, judged on the text of each part before its first dot), and the extension is `.md` or `.txt` in any letter case. A note created on a Mac must be writable on Windows, hence the Windows rules everywhere. Two paths that differ only by letter case are the same note on Windows and macOS: when a wanted path collides that way with a different existing path, the incoming file is stored under its conflict name (see the sync protocol).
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
| `undo` | object, optional | How to reverse it: `{"kind": <kind>, "id": <8 hex>, ...}`. Only on `ok` lines that changed something (not `denied`, `error` or `dry_run`). `id` is 8 lower-case hex characters and is what `undo_action` takes. Kinds below |
| `undo_info` | object, optional | Written by the Swift side on an `undo_action` line: where the undone item went. `{"restored_to":"/Users/example/Documents/old.zip"}`. `restored_to` is a path string of 1 to 500 characters. Never file contents. Only on `undo_action` lines with `result` `ok` |

### Undo kinds

One kind per undoable tool (`tools.json` says which with `undo_kind`). The kind must match the line's `action`. Extra fields are exactly the ones listed, no others.

| `kind` | For action | Extra fields | What `undo_action` does |
|---|---|---|---|
| `restore_from_trash` | `move_to_trash` | none | Restores the item the `id` names from the Recycle Bin or Trash |
| `trash_note` | `add_note` | `path` (a safe note path, the note that was written) | Moves that note to the Trash. Refused (`error`) if the note was edited since, so a later edit is never lost |
| `remove_memory_line` | `remember` | `sha256` (64 lower-case hex: SHA-256 of the exact appended line as UTF-8, without the line ending) | Removes the one line with that hash from `memory.md` (writes the `.bak` first). If it is gone, `error` |
| `cancel_timer` | `set_timer` | none | Cancels the timer whose id is `id` (`set_timer` returns it) |
| `cancel_reminder` | `add_reminder` | none | Removes the reminder whose id is `id` (`add_reminder` returns it) |

`move_to_trash` takes up to 100 paths but **writes one log line per path**, each with its own `target` (one path) and its own `undo.id`. `undo_action` undoes one id; "undo all" in the UI is a loop over the ids, and a partial result is normal (each line says `ok` or `error`). `cancel_timer`, `complete_reminder` and `undo_action` itself are not undoable.

No other fields (`undo_info` is the only optional one besides `undo`). The log never leaves the device: it is **never synced**, never uploaded, never put in a report without the owner looking at it first.

### Rules

- Every tool call with an `effect` of `write` or `destructive` in tools.json writes one line, including refused ones (`denied`) and dry runs. `action` must be a tool name from tools.json, and an `undo_action` line's `target` must be 8 hex characters.
- Anything that deletes goes to the Recycle Bin or Trash. There is no permanent delete tool.
- Undo reads the log: `undo_action {action_id}` finds the line with that `undo.id`, reverses it (for example restores from the Trash), and appends a new line. The log is append only, so the original line is never edited; the new line has `"action":"undo_action"` and `target` set to the original `undo.id`, and may carry `undo_info` saying where the item went (the Windows side may omit it). An action whose id appears as the target of an `ok` undo line counts as undone.
- If an item is gone from the Trash, undo returns `result: "error"`, and says so in plain words.
- Rotate at 5 MB: rename to `actions.log.1`, keep the last 3.
