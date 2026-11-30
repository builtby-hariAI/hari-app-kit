<!-- Built by Hari - MIT License -->
# Shared conventions for apps Built by Hari

Formats every app (and any personal app of Hari's) uses, so memories, logs and tools line up across Windows and Mac. These are conventions only: no code or data is shared through them.

## memory.md

One Markdown bullet per fact:

```
- <fact> (source: claude|local|owner, date: YYYY-MM-DD)
```

- `source`: who added it. `local` = a local model (Ollama), `claude` = Claude, `owner` = typed or approved by the user.
- Never store passwords, keys, card numbers or health identifiers.
- A fact that conflicts with an older one keeps both, newest first, until the owner picks.

## actions.log

JSON Lines, one object per action:

```json
{"time":"2026-11-30T13:50:00-06:00","action":"move_to_trash","target":"<path>","brain":"cloud|local","dry_run":false,"result":"ok|error|denied"}
```

- Never log file contents, prompts or transcripts.
- Anything that deletes goes to the Recycle Bin / Trash. Undo reads this log.
- `time` is ISO 8601 with offset.

## Tool names

Agents use these names with the same meaning on every platform:

| Tool | What it does |
|---|---|
| `system_stats` | CPU, GPU, RAM, temps, disk, battery (schema in PC-Manager `docs/MAC.md` / telemetry `SCHEMA.md`) |
| `add_note`, `read_notes`, `remember` | Notes and memory.md |
| `open_app`, `open_file`, `find_files` | Launch and search (read-only search) |
| `move_to_trash` | Never a permanent delete |
| `frontmost_app` | Which app is in front |
| `run_shortcut` | Only shortcuts/actions the owner listed in Settings |
| `show_widget`, `update_widget`, `remove_widget`, `list_widgets` | On-screen widgets |
| `game_mode` | PC Manager: on/off (AI pauses while on) |

Full schemas, protocols and golden fixtures for all of the above: [../spec/README.md](../spec/README.md). Design: [DESIGN.md](DESIGN.md).
