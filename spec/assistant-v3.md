<!-- Built by Hari - MIT License -->
# Assistant spec v3

The contract for the personal assistant: instant answers, the tool manifest, memory v3, persona layers, device actions, handoff and voice events. Node (Windows) and Swift (Apple) both build to this text and must both pass the fixtures in `fixtures/assistant-v3/`.

It **adds to** spec 1. Nothing in spec 1 is removed: `memory.md`, `actions.log`, `tools.json`, the sync protocol, the hub endpoints and the persona file keep working as written. Where this file says "v1" it means those files.

Reference code: [test/ref-v3.js](test/ref-v3.js). Test: `node --test spec/test/assistant-v3.test.js`.

## 0. Rules that hold everywhere

1. **No wake word. No always-on microphone.** Voice starts only from a press: a key, a tap, a button, a touch. The mic is open only between `press` and `release`. No code path, event type, setting or model in this spec listens for a name or a phrase. There is nothing to opt in to.
2. **Privacy first.** Everything here is off until the owner turns it on. Nothing leaves the paired devices without a yes. The assistant never starts by itself and never speaks first.
3. **One toolbox.** Instant answers, the local brain, the Claude brain and other devices all call the same tools through the same checks, the same `actions.log` and the same undo.
4. **Claude through the logged-in CLI.** The cloud brain is `claude -p` run as the signed-in user. No API key is read, stored or asked for by the default build. (The kit's "own key" adapter is a separate, off-by-default sample.)
5. **Licences.** Nothing under GPL, AGPL or a non-commercial licence is bundled. That includes models and voices.
6. Lengths are Unicode code points and every "sorted" is UTF-8 byte order, as in [memory-and-actions.md](memory-and-actions.md).

### Fixture files, one per package

| Package | Fixture | Section |
|---|---|---|
| S05 instant answers | `fixtures/assistant-v3/instant-answers.json` | 1 |
| S12 tool manifest and loader (also S14, S15) | `fixtures/assistant-v3/tool-manifest.json` | 2 |
| S13 timers, reminders, alarms | `fixtures/assistant-v3/timers-reminders.json` | 2.5 |
| S10 memory v3 (Swift twin: S16) | `fixtures/assistant-v3/memory-v3.json` | 3 |
| S11 persona layers (Swift twin: S16) | `fixtures/assistant-v3/persona-layers.json` | 4 |
| S18 device actions (Swift twin: S20) | `fixtures/assistant-v3/device-actions.json` | 5 |
| S19 handoff (Swift twin: S20) | `fixtures/assistant-v3/handoff.json` | 6 |
| S04, S06, S07, S09, S21 voice | `fixtures/assistant-v3/voice-events.json` | 7 |

Every file has `"assistant_spec": 3` and a `"package"` field. All content is made up.

## 1. Instant answers

A small matcher runs **before** any brain. A confident match is answered on the device with no model. Anything else returns "no match" and the ask goes to the brain unchanged.

### Matching

1. Refuse input that is empty or longer than 120 code points.
2. Normalise: lower-case, curly quotes to `'`, drop trailing `? ! . , ;`, collapse white space, trim.
3. Strip one polite lead (`hey|hi|ok|okay`, then the assistant's name, then `please`, `can|could|would|will you`, `i want|need you to`) and up to two polite tails (`please`, `for me`, `right now`, `now`, `thanks`, `thank you`). The name is the `aiName` setting, lower-cased. It is ordinary typed or already-transcribed text after a press. It is never listened for.
4. Test the patterns below in this order. Every pattern is anchored to the whole sentence. First match wins.

Order: `yes`, `no`, `time`, `date`, `help`, `undo`, `game_on`, `game_off`, `game_status`, `stats`, `memory_list`, `memory_forget`, timers (`timer_set`, `timer_list`, `timer_cancel`), `alarm_set`, `volume`, `media`, `units`, `math`, `open_site`, `open_app`.

| Intent | Example | Tool (section 2) | Notes |
|---|---|---|---|
| `time`, `date` | "what time is it" | none | Device clock and locale |
| `math` | "what's 12 times 12" | none | `+ - * / ^ %`, brackets, `sqrt`, "N percent of M". Needs an operator. Result to 10 significant digits |
| `units` | "convert 10 km to miles" | none | Length, mass, volume, temperature. Both units must be the same kind |
| `timer_set` | "set a timer for 10 minutes" | `set_timer` | 1 s to 24 h. "remind me in 15 minutes to stretch" is a labelled timer |
| `timer_list`, `timer_cancel` | "show my timers" | `list_timers`, `cancel_timer` | Cancel by label, the only one, or all |
| `alarm_set` | "set an alarm for 7 am" | `set_alarm` | From S13 |
| `open_app` | "open spotify" | `open_app` | At most three words, none a common sentence word. **Asks yes or no first** |
| `open_site` | "open youtube" | `open_url` | A known site name or a plain domain. https only. **Asks yes or no first** |
| `stats` | "cpu temp" | `system_stats` | |
| `game_on`, `game_off`, `game_status` | "turn on game mode" | `set_game_mode`, `game_mode` | The owner's own words, so no card |
| `memory_list` | "what do you know about me" | `list_memory` | From S10. Section 3.4 |
| `memory_forget` | "forget that" | `forget` | From S10. Section 3.5. Always a card |
| `volume`, `media` | "volume up" | `set_volume`, `media_key` | From S14 |
| `help`, `undo` | "undo that" | none, `undo_action` | Undo takes the newest undoable action |
| `yes`, `no` | "go ahead" | none | Only while a confirm is pending, for 60 s. Otherwise no match |

### Rules

- The call goes through the toolbox with origin `owner` (section 2.4). It is validated, logged and undoable like any other call. The matcher never touches files, apps or the network itself.
- A phrase that opens something is confirmed first, because speech can be misheard. The pending question lasts 60 s. Any other input clears it.
- Budget: match and answer in under 50 ms, zero brain calls.
- A missing tool (for example no timers on this device) is "no match", not an error.
- Spoken and shown text is localised by the app. The spec fixes the intent, the arguments and the tool call only.

Fixture: `instant-answers.json`. `phrases` holds exactly 60 asks with intent, arguments and tool call (the S05 core set). `fall_through` holds asks that must not match. `with_name` shows the name lead. `v3_added` holds the asks later packages add (S10, S13, S14).

## 2. Tool manifest

A tool is a folder with a `tool.json` manifest and code. A folder dropped into the tools folder loads with no change to the app. This is the "action pack" a kit user writes. The built-in tools use the same format.

### 2.1 Fields

```json
{
  "manifest": 3,
  "name": "coin_flip",
  "description": "Flip a coin. A sample read-only tool for the action pack docs.",
  "input_schema": { "type": "object", "properties": {}, "additionalProperties": false },
  "risk": "read",
  "changes": [],
  "confirm": "never",
  "undo": null,
  "remote": "allow",
  "game_mode": "run",
  "mcp": true,
  "platforms": ["win", "mac"],
  "entry": "index.js"
}
```

| Field | Values | Meaning |
|---|---|---|
| `manifest` | `3` | Format number |
| `name` | `^[a-z][a-z_]{1,39}$` | Unique. Not one of the forbidden names (`shell`, `run_command`, `exec`, `delete_file`, `permanent_delete`) |
| `description` | 1 to 300 | Shown to the model and on the confirm card |
| `input_schema` | JSON Schema | An object schema with `properties` and `additionalProperties: false`. Same shape as v1 (Anthropic tool format), so one definition feeds Claude, a local model and Swift |
| `risk` | `read`, `write`, `destructive` | Same as v1 `effect`. Swift: `read` is `ToolRisk.safe`, the others are `.risky` |
| `changes` | list of `files`, `notes`, `memory`, `settings`, `apps`, `network`, `timers`, `clipboard`, `media`, `screen`, `devices` | What it can change. Empty for `read` |
| `confirm` | `never`, `model`, `always` | When a confirm card is shown (2.4) |
| `undo` | `null` or `{"kind": "<undo kind>"}` | How it is reversed. The kind goes in the log line as in v1 |
| `remote` | `never`, `allow`, `confirm` | May another paired device ask for it (section 5) |
| `game_mode` | `run`, `pause` | `pause` = refused (`denied`) while Game Mode is on. Same as v1 `pauses_in_game_mode` |
| `mcp` | boolean | Offered to the Claude brain (2.6) |
| `platforms` | optional list of `win`, `mac`, `ios` | Absent = all. On other platforms the tool is absent, not failing |
| `entry` | optional `^[a-z0-9_-]+\.js$` | Node entry file inside the folder. No paths |
| `notes` | optional string | For people |

No other field is allowed.

### 2.2 Rules a loader enforces

A manifest that breaks one of these is refused and the tool does not load:

1. A `read` tool has empty `changes`, `undo: null`, and `confirm` of `never` or `always`.
2. A `write` or `destructive` tool lists at least one change.
3. A `destructive` tool has `confirm: "always"`.
4. A tool that changes `network` (it sends something) has `confirm: "always"`.
5. A tool that changes `settings` has `confirm` of `model` or `always`.
6. `confirm: "always"` never goes with `remote: "allow"`.
7. A `write` tool that changes `files`, `notes` or `memory` has an `undo` kind or a confirm. (`undo_action` is the one exception.)
8. Nothing deletes for good. Deleting means the Recycle Bin or Trash. No tool runs a shell or arbitrary commands.

A pack tool runs under the same limits as a built-in: validated input, a time limit, safe paths only, one log line per `write` or `destructive` call.

### 2.3 The v1 tools

Every entry in [tools.json](tools.json) is a v3 tool. Its manifest is the v1 entry plus these defaults:

| v3 field | From v1 |
|---|---|
| `risk` | `effect` |
| `undo` | `{"kind": undo_kind}` when `undoable`, else `null` |
| `game_mode` | `pause` when `pauses_in_game_mode`, else `run` |
| `confirm` | `always` when destructive, else `never` |
| `remote` | `confirm` when destructive, `allow` when read, `never` when write |

The fixture key `v1_upgrade` gives the full result for each of the 23 v1 tools, with `changes` and these chosen differences: `remember` confirms always (the owner is asked before every saved fact); `run_shortcut` confirms for a model; `open_app`, `set_timer`, `add_reminder`, `cancel_timer` and `complete_reminder` are `remote: "allow"`; `read_notes`, `find_files`, `frontmost_app` and `list_widgets` are `remote: "never"`. `move_to_trash` now always shows a card.

New in v3 (full manifests under `added_tools`): `list_memory`, `forget`, `set_alarm`, `cancel_alarm`, `list_alarms`, `open_url`, `set_game_mode`, `list_devices`, `send_file`, `media_key`, `set_volume`, `clipboard_read`, `run_on_device`. New undo kinds: `restore_memory_line` (`forget`), `cancel_alarm` (`set_alarm`), `restore_game_mode` (`set_game_mode`), `restore_volume` (`set_volume`). Later tools (PC health, cleanup) add their own manifests in their own package.

### 2.4 Origin and confirm

Every call has an **origin**:

| Origin | Meaning |
|---|---|
| `owner` | The owner's own words or click on this device: an instant answer, a button |
| `brain` | A model chose the call, local or cloud |
| `remote` | Another paired device asked (section 5) |

A confirm card is shown when: `confirm` is `always`; or `confirm` is `model` and the origin is `brain`; or the origin is `remote` and `remote` is `confirm`. The card names the tool in plain words and its target (file names and sizes, the app, the device, the fact). It waits up to 120 s. No answer, or no way to ask, means **no** (`denied`). Fixture: `confirm_cases`.

Extra origin rules (`origin_rules`): a model may turn Game Mode on, never off (`set_game_mode {active:false}` with origin `brain` is `denied`). `run_on_device` never targets `run_on_device`.

`actions.log` gains two optional fields: `origin` (`owner`, `brain`, `remote`) and, for `remote`, `from` (the asking device id, 1 to 32 hex). A spec 1 reader may ignore them.

### 2.5 Timers, reminders, alarms

Same tool names on Windows and Apple: `set_timer`, `cancel_timer`, `list_timers`, `add_reminder`, `list_reminders`, `complete_reminder` (v1) plus `set_alarm {time: "HH:MM", label?}`, `cancel_alarm {id}`, `list_alarms`. Ids are 8 hex.

- State is kept in `timers.json` in the app data folder (atomic write). A timer survives a restart.
- On start: a timer still in the future keeps running; one that ended while the app was closed fires once, marked late; one more than 24 hours late is dropped silently.
- An alarm fires at the next time the local clock shows `HH:MM`. If that minute is now or past, it is tomorrow. It fires once.
- When one fires: a toast, and a sound for timers and alarms only. **Nothing is spoken.** In Game Mode the toast is silent.
- With no timers, alarms or reminders set, the app registers no OS timer at all.

Fixture: `timers-reminders.json`.

### 2.6 Tools for the Claude brain (MCP)

The Claude brain gets the same toolbox through a local MCP server. Nothing else changes: same validation, same log, same undo, same cards.

- The app starts a stdio MCP server named `assistant` as a child process, only for the length of a turn (or while a warm `claude` process is kept, see S08). It listens on no port.
- It lists every loaded tool with `mcp: true`, as `mcp__assistant__<name>`, with the manifest `description` and `input_schema`.
- The CLI is started with only this server and only these tools allowed (for example `claude -p --mcp-config <file> --strict-mcp-config --allowedTools <list>`; the exact flags follow the installed CLI and are checked in S15). The CLI's own file, shell and web tools are not allowed.
- A call arrives with origin `brain`; the log line has `brain: "cloud"`. A tool that needs a card blocks until the owner answers, then returns the result or a plain "the user said no".
- `mcp: false` keeps a tool off this list. `list_memory` is `false`: "what do you know about me" is answered on the device, and the full memory is never handed to a cloud model in one piece.
- Tool **output** sent back to Claude follows the same privacy rules as a prompt: never `actions.log`, never the People section, never a `local_only` fact.
- A local model gets the same list through its own tool format. `mcp` only controls the Claude list.

Fixture: `tool-manifest.json` key `mcp` (`allowed_tools` is the exact sorted list for the built-in set).

## 3. Memory v3

`memory.md` stays the source of truth, one fact per line, exactly as in spec 1. An old file loads unchanged and an old reader can read a file a v3 writer wrote. Asking before saving stays.

### 3.1 Groups

Each fact has one group: `people`, `places`, `work`, `devices`, `likes`, `other`.

The group is **not** written into `memory.md`. It lives in the sidecar `facts.json` (the sync v2 file that already holds each fact's `id` and `hlc`), as the optional field `g`. A second optional field `lo: true` marks a fact **local only**: it is never sent to a cloud brain. Both fields sync with the fact. A reader that does not know them ignores them.

A fact with no `g` gets one by the cue rule, once, when first seen: take the fact's tokens (3.2); the first group, in the order above, with a cue word among the tokens wins; none means `other`. The cue lists are in the fixture (`group_cues`). The owner can change a group in the memory book.

### 3.2 Tokens

1. Lower-case (Unicode default mapping).
2. Take every run of letters and digits (`[\p{L}\p{N}]+`).
3. If a token has more than 3 code points and ends in `s`, drop that one `s`.
4. Drop tokens shorter than 2 code points and tokens in the stop list (`stopwords` in the fixture; the list is stored after step 3).

The result is a set.

### 3.3 Which facts reach a prompt (top N)

For each ask, with `N = 20` and `fill = 5`:

1. Leave out `local_only` facts when the brain is cloud.
2. Score each fact: the number of the ask's tokens that are also the fact's tokens.
3. Take facts with a score above 0, highest score first; ties by newer `date`, then by fact text ascending. Keep at most N.
4. If fewer than `fill` were kept, add the newest remaining facts (same tie rule) until there are `fill`.

No embedding model, no new process, no network. At most 20 facts are in a prompt however many are stored. Fixture: `pick`, and `bulk` (500 generated facts) with `bulk_pick`.

### 3.4 "What do you know about me"

Intent `memory_list`, tool `list_memory {group?, query?, limit?}`. Answered on the device with no model. The answer: the total, the count per group, and the five newest facts (`summary` in the fixture). Spoken: the total and up to five facts. Shown: a card with every fact by group, each with a forget button. With `group`, only that group. `list_memory` is never remote and never offered to Claude.

### 3.5 "Forget that"

Intent `memory_forget`, tool `forget {fact}`.

1. No words after "forget that": the target is the last fact saved or shown in this conversation. None means "nothing to forget".
2. With words ("forget that I like oat milk"): score every fact as in 3.3. One top score: that fact. A tie: ask which, listing up to five. No match: say so.
3. **Always** a confirm card that shows the exact fact. One yes removes one fact. Never more than one per yes.
4. Removing writes `memory.md.bak` first, removes the one line, and writes a sync v2 tombstone so the fact does not come back from another device. Undo kind `restore_memory_line`.

Fixture: `memory-v3.json` (`forget`).

## 4. Persona layers

Three layers, compiled into the system prompt in this order, with a size cap:

| # | Layer | What | Where it lives | Cap |
|---|---|---|---|---|
| 1 | Default | Neutral, short. A base text and a default tone line | In the app | base 800 |
| 2 | Persona pack | Name, tone, voice, do's and don'ts. Shareable. **No personal facts** | A setting. May sync | 2000 |
| 3 | Private profile | `personality.md` from the importer ([persona.md](persona.md)) | **Hub only.** Never in a repo, a pack, or on a satellite | 4000 |

Total cap for the three: 6000 code points. Memory facts (section 3) are a separate block.

### 4.1 Compile

1. `default`: the base text, cut to 800.
2. A pack, when one is active, **replaces the default tone line** with its own text (4.2). Without a pack the default tone line is used.
3. `profile`: only on the hub. Take sections with status `approved`, in file order. Drop `People` for a cloud brain unless "share people with Claude" is on (spec 1 rule). Render each as `## <name>` + newline + body, joined by a blank line. The room is `min(4000, 6000 - layers 1 and 2)`. Add whole sections while they fit. The first section that does not fit, and every one after it, is dropped. If the very first section alone does not fit it is cut to the room.
4. `safety`: the app's own rules (Game Mode, no shell, trash not delete, ask before saving) always come last. No layer can override them.

A satellite asks the hub to add the profile (`use_persona`); the text never leaves the hub. Fixture: `compile` gives the layer order, the size of each layer and what was dropped, for each case.

### 4.2 Persona pack

One JSON file, `persona-pack.json`:

```json
{ "pack": 1, "id": "sunny-calm", "name": "Sunny", "tone": "calm", "roast": false,
  "voice": { "rate": 0.95, "pitch": 1, "hint": "warm, low" },
  "dos": ["Give the answer first."], "donts": ["Do not use slang."],
  "greeting": "Hello, what do you need?", "author": "Example Author", "licence": "CC0-1.0" }
```

- Required: `pack` (1), `id` (`^[a-z0-9][a-z0-9-]{1,39}$`), `name` (1 to 30, letters, digits, space and `' . _ -` only), `tone` (`friendly`, `calm`, `no-nonsense`, `custom`), `roast`.
- `tone_text` (1 to 300, one line) only with `tone: "custom"`, and then required.
- Optional: `dos`, `donts` (at most 12 lines each, 1 to 200, one line), `voice` (`rate` and `pitch` 0.5 to 2, `hint` up to 60), `greeting`, `author`, `licence` (up to 200).
- No other field. There is no place for facts, people or memory.
- The pack text in the prompt: `Tone: <tone or tone_text>, light roast allowed.` or `, no roasts.`, then `Do:` and its lines as `- ` bullets, then `Don't:` and its lines. At most 2000.
- `name` is offered as the assistant name; the owner says yes before `aiName` changes.

**An import is refused**, with nothing saved, when any text in the pack is a `memory.md` fact line (with or without the leading `- `), looks like a secret (spec 1 rule), or holds an email address or a phone number, or when a rule above fails. An export runs the same check, so a pack with personal data cannot be written either.

Export is canonical: keys sorted, two-space indent, LF, one trailing newline. Import then export gives the same bytes. Fixture: `persona-layers.json` (`packs`, `refused`).

## 5. Device actions

Any paired device can ask another to run **one** tool. This generalises the hub control routes (`/api/control/open_app` and the others stay as they are).

### 5.1 Wire

`POST /api/control/tool` on the hub, same auth as the other control routes:

```json
{ "target": "a1a1a1a1", "tool": "open_app", "input": { "name": "Spotify" }, "request_id": "<26 base32>" }
```

`target` is a device id, or `hub`. When the target is another device, the hub passes the request over the sync session as `tool-req` and returns the `tool-res` it gets back. The hub checks pairing and rate; **the target makes every other decision**.

Answer: `200 {ok, target, tool, result, undo_id?}` or `{error, message}`.

### 5.2 The target decides, in this order

| # | Check | Refusal |
|---|---|---|
| 1 | The asking device is paired with the target | `401 not_paired` |
| 2 | "Let my devices control this one" is on (off by default) | `403 control_off` |
| 3 | The body is well formed, one tool, a `request_id` | `400 bad_request` |
| 4 | The target is this device | `404 unknown_target` |
| 5 | The tool is loaded here | `404 unknown_tool` |
| 6 | Its manifest says `remote` is not `never` | `403 tool_not_remote` |
| 7 | Game Mode is off here, or the tool is `game_mode`, `set_game_mode` or `system_stats` | `403 game_mode` |
| 8 | The input passes the tool's schema | `400 bad_request` |
| 9 | For `open_app`: the app is on this device's allowed list | `403 app_not_allowed` |
| 10 | A `request_id` seen in the last 10 minutes returns the first answer and runs nothing | (replay) |
| 11 | `remote: "confirm"` or `confirm: "always"`: a card **on the target** | `403 denied_by_user`, `408 confirm_timeout` |

Then the tool runs through the target's toolbox with origin `remote`. The target writes the log line (`origin: "remote"`, `from`). Undo happens on the target; the asking device may undo only the `undo_id` it was given.

Limits: 30 requests per minute per device, 64 KB, one tool per request, no chains (`run_on_device` is `remote: "never"`). Nothing is queued for an offline device: `502 target_unreachable`.

A brain uses the tool `run_on_device {device, tool, input}`; a model's call shows a card on the asking device first (`confirm: "model"`). "Turn on Game Mode on my PC" said to the phone is one such call.

Fixture: `device-actions.json`.

## 6. Handoff

Off by default (setting `handoff`). When on, a conversation syncs through the hub like notes do, encrypted on the same session, to paired devices only.

### 6.1 Conversation

```json
{ "v": 3, "id": "<26 base32>", "started": "<hlc>", "updated": "<hlc>",
  "turns": [ { "at": "<hlc>", "device": "c3c3c3c3", "role": "user", "via": "voice", "text": "...", "speaker": null } ] }
```

- `at` is an HLC stamp made by the turn's device; its node part equals `device`. It is the turn's key.
- `role`: `user` or `assistant`. `via`: `voice` or `typed`. `text`: 1 to 8000. No audio, ever.
- `speaker`: the device that spoke this turn, or `null`. Only an assistant turn with `via: "voice"` has one, and it equals `device`.
- At most the last 50 turns travel. Satellites keep a conversation 24 hours; the hub follows the chat history setting.
- Merge: union of turns by `at`, sorted by `at`, last 50. `updated` is the largest `at`. Merge is symmetric.
- A changed conversation reaches the other devices within 2 s when they are online.

### 6.2 "Continue from"

A device shows one card, "Continue from <device name>", for the conversation with the newest `updated` when: handoff is on, `updated` is within the last 10 minutes (and not more than a minute ahead of this clock), and its last turn was made on **another** device. Tapping the card opens that conversation here. Nothing happens without the tap.

### 6.3 One device speaks

- A reply is spoken only by the device that got the `press` for that turn. A typed turn is spoken by nobody.
- Other devices show the new turns silently.
- **No device ever listens, answers or speaks because another device was pressed.**
- Tools in a continued conversation run on the device now in use, unless the call is `run_on_device`.

Fixture: `handoff.json`.

## 7. Voice events

One event stream per device, the same names on Windows and Apple. Each event:

```json
{ "v": 3, "type": "press", "seq": 1, "t_ms": 0, "turn": 1, "source": "hotkey" }
```

`seq` goes up by one. `t_ms` never goes back. `turn` goes up by one on each `press`; every other event carries the turn of the last press.

| Type | Extra fields | Meaning |
|---|---|---|
| `press` | `source`: `hotkey`, `orb`, `tray`, `phone_button`, `action_button`, `dock_touch`, `shortcut`, `keyboard_key` | The owner asked to talk. **The mic opens.** |
| `partial` | `text` | Text so far. May change |
| `release` | `by`: `key`, `press`, `vad`, `timeout` | **The mic closes**, within 100 ms |
| `final` | `text` | The final text. Empty means nothing was heard and the turn ends |
| `speak_start` | `sentence` (from 0) | This sentence starts playing |
| `speak_stop` | `sentence`, `reason`: `done`, `barge_in`, `cancel`, `error`; `last: true` on the final sentence | It stopped |
| `barge_in` | | A press or tap came while thinking or speaking. Sound stops within 200 ms and the brain call is cancelled. The next event (after any `speak_stop`) is the new `press` |
| `cancel` | | The owner dropped the turn (Esc) |
| `error` | `code` | No microphone, permission denied, brain unreachable |

**There is no wake event.** There is no event that opens the mic except `press`, and `press` only comes from a physical or on-screen action by the owner. `vad` (end-of-phrase detection) can only *close* the mic early after a press. `timeout` closes it after 60 s. A press style where a second press ends the phrase reports `release` with `by: "press"`.

Order: `press`, any `partial`s, `release`, `final`, then per sentence `speak_start` and `speak_stop`. Speech is sentence by sentence: the first sentence starts while later ones are still arriving. A stream never ends with the mic open or a sentence playing.

Mapping to the Swift state machine (`Voice/PushToTalk.swift`): `press` is `PTTEvent.pressDown`; `release` and `final` together are `pressUp(transcript:)`; `cancel` is `cancel`; `speak_stop` with `done` is `speechFinished(turn:)`; `error` is `failed`. Phases: `listening`, `thinking`, `speaking`, `idle`. In Game Mode (`setPaused`) a press is refused with a cue and no event stream starts.

Processes: speech-in and speech-out helpers start on the first press and are gone 60 s after the last event. With voice off no hotkey is registered and nothing can open the mic.

Fixture: `voice-events.json` (`valid`, `invalid` with the reason, `swift_map`).

## 8. Compatibility notes

- Read against HariAI `win/ai/core` (toolbox, memory, persona prompt), `win/ai/persona` (importer), `win/ai/instant` (matcher; the 60 phrases pass it as written), `win/services/sync` (`facts.json`, HLC, tombstones), `win/services/brain/control` (hub control routes and error names) and the Swift `HariAICore` (`Tools/Tool.swift`, `Voice/PushToTalk.swift`, `Timers`, `Reminders`).
- Known gaps the later packages close: the Node `game_mode` tool takes `{action}` today and becomes `set_game_mode`; the Node undo kinds (`trash_restore`, `note_append`, `memory_line`) move to the spec names; the instant matcher's name lead becomes the `aiName` setting; `move_to_trash` gains its card.
- A change here is its own commit and changes the fixtures in the same commit.
