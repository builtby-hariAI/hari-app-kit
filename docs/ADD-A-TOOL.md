<!-- Built by Hari - MIT License -->
# Add a tool

Built by Hari. A tool is something the assistant can do: read a clock, add a note, open a link. This page shows how to add one safely. The code is in `template-assistant/src/core/tools.js` and `tools-builtin.js`.

## The shape

A tool is a plain object:

| Field | Required | What it does |
|---|---|---|
| `name` | yes | `lower_snake_case`, starts with a letter, up to 32 characters. The regex is `^[a-z][a-z0-9_]{0,31}$` |
| `description` | no | One line. The assistant reads it, and `/tools` shows it |
| `run(args)` | yes | Does the work. Returns the result. It may be async |
| `mutating` | no | `true` if the tool changes something. Then it must have `undo` |
| `undo(args, result)` | only if `mutating` | Reverses one call. Gets the same `args` and the `result` from `run` |
| `confirm` | no | `true` makes the app ask a Yes/No question before every run |
| `describeCall(args)` | no | The text shown in that question. Without it the app shows the tool name and JSON args |

The registry refuses a tool at start-up if the name is bad, `run` is missing, the name is a duplicate, or `mutating` is set without `undo`. You find those mistakes on the first run, not in use.

## Risk levels

The code reads two flags, `mutating` and `confirm`. It has no field called "risk". Use these three levels as your rule, and map each one to the flags:

| Level | What it does | Flags | Example |
|---|---|---|---|
| 0. Read | Changes nothing on this PC | none | `time` |
| 1. Change | Changes your data here | `mutating: true`, with `undo` | `notes` |
| 2. Leave | Sends, opens, or changes something outside the app | `confirm: true`, plus `mutating` and `undo` if it also changes state | `open_url` |

When you are unsure, pick the higher level.

## Confirm and undo

**Confirm.** Before a `confirm` tool runs, the app calls `confirmDialog` in `src/main.js`. That is a native Windows dialog, owned by the main process. The web page cannot click it. The default button is **No**. Anything but a clear **Yes** means the tool does not run, and the assistant replies "Okay, I did not do that."

**Undo.** The registry keeps the last 20 successful calls of `mutating` tools. `/undo` reverses the newest one. The history lives in memory, so it is gone when the app restarts. A call that throws is not recorded. A declined call is not recorded.

## Step by step

1. **Write the tool.** Open `src/core/tools-builtin.js` and copy `notesTool` for a change, or `timeTool` for a read. Keep it in that file, or in a new file next to it.
2. **Register it.** In `buildAssistant()` in `src/main.js`, add a `tools.register(...)` line next to the three that are there. Pass what the tool needs, such as a file path under `dataDir`.
3. **Test it.** Add a test to `test/tools.test.js`, using `createTools()` directly, as the existing tests do. Test the undo too.
4. **Run it.** Start the app, type `/tools`, then `/tool <name> {json}`.

## Example: a read-only tool (level 0)

```js
const greetTool = () => ({
  name: 'greet',
  description: 'Say hello to a name. args: {name}',
  run: (args) => 'Hello, ' + String(args.name || 'there').slice(0, 40),
});
```

Register it with `tools.register(greetTool());`.

## Example: a changing tool (level 1)

Write `run` and `undo` as a pair. `undo` must put back exactly what `run` changed, and nothing else.

```js
const tagTool = ({ file }) => ({
  name: 'tag',
  description: 'Add a tag to a note. args: {id, tag}',
  mutating: true,
  async run(args) {
    // ...read the file, add the tag to the note with id args.id, write it back...
    return { id: args.id, tag: args.tag };
  },
  async undo(args, result) {
    // ...remove exactly result.tag from the note with id result.id...
  },
});
```

Use `writeJson` and `readJson` from `@builtbyhari/persist`, as `notesTool` does. They write through a temporary file, so a crash does not leave half a file.

## Example: a level 2 tool

Copy `openUrlTool`. It sets `confirm: true`, checks its input (https only), and returns a short text. Anything that sends a message, moves money, or deletes data is level 2 and needs its own design. Ask first. Do not add it on a whim.

## How the assistant calls tools

- A slash command runs a tool directly: `/tool <name> {json}`.
- A brain can ask for one tool per reply, with a line `TOOL: <name> <json args>`. The assistant runs it through the same registry, so `confirm` and `undo` still apply.
- The brain is told the tool names in its prompt. It does not see the descriptions, so name tools plainly.

Keep `run` strict about its input. The brain writes the JSON, and it can be wrong.

## Checklist

- [ ] The name is lower_snake_case and unique.
- [ ] The right level, with the flags to match.
- [ ] `mutating` tools have an `undo` that reverses exactly one call.
- [ ] Level 2 tools have `confirm: true` and a `describeCall` a person can read.
- [ ] Input is checked. Output is short text or a plain object.
- [ ] A test covers the run and the undo.
- [ ] Nothing in the tool sends data off the PC without a yes. See [PRIVACY-LINE.md](PRIVACY-LINE.md).
