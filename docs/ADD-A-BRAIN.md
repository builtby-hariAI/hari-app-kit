<!-- Built by Hari - MIT License -->
# Add a brain

Built by Hari. A brain is whatever writes the answers. The template has three, tried in the order you set: **Claude** first, then a **local model**, then your **hub**. The local model and the hub are stubs. They do nothing until you plug in a function. The code is in `template-assistant/src/core/router.js` and `providers/`.

## How the router works

The router holds a list of providers. Each one has:

- `id`: a short name, such as `claude-cli`.
- `available()`: returns true when the brain can be used now.
- `ask({ system, prompt })`: returns `{ text }`.

When the assistant needs an answer, the router tries each brain in your order. A brain is skipped when `available()` is false. A brain that throws, or returns an empty answer, counts as a failure, and the router moves on. If every brain fails, the app says why for each one.

The order is `brainOrder` in `settings.json`, set on the Settings page. An empty order means no brain. Slash commands and tools still work.

## The prompt

The brain receives the system text and the user's message. The system text holds three things, in this order:

1. The personality from `personality.md`.
2. The memories the user said yes to, the last 40.
3. Short rules: how to suggest a memory (`REMEMBER: <text>`) and how to call a tool (`TOOL: <name> <json>`), and the tool names.

The brain's reply is shown to the user. Any `REMEMBER:` line becomes a proposal the user must accept. Any `TOOL:` line runs through the tool registry, so `confirm` and `undo` still apply. See [ADD-A-TOOL.md](ADD-A-TOOL.md).

## 1. The Claude brain (default)

`src/core/providers/claude-cli.js` runs your own logged-in Claude Code:

```
claude -p --output-format text
```

How it stays safe:

- `shell: false`. No shell reads the prompt.
- The prompt goes in on stdin, never on the command line.
- The working folder is a new empty temporary folder. The CLI sees none of your files. The folder is deleted after each call.
- A timeout kills the process. It is `claudeTimeoutSec` in `settings.json`, 120 seconds by default, between 10 and 600.
- The answer is capped at 1 MB.
- The app looks for `claude.exe` on your PATH. On Windows a `.cmd` shim will not work, because it needs a shell.

No API key is stored. The app does not send anything itself. Your `claude` sends the prompt to Anthropic under your own login. Read [PRIVACY-LINE.md](PRIVACY-LINE.md) for what that means for your data.

To test the provider without Claude, pass `bin` and `args` to `createClaudeCliProvider`. The tests use `test/fixtures/fake-claude.js` this way.

## 2. A local model (optional)

`createLocalModelProvider` in `src/core/providers/local-model.js` is a stub. Give it a `generate` function:

```js
createLocalModelProvider({
  generate: async ({ system, prompt }) => {
    // call your local runtime here and return its text
    return 'answer text';
  },
});
```

In `buildAssistant()` in `src/main.js`, replace the bare `createLocalModelProvider()` with this call. Check the runtime's licence before you bundle it. Models and runtimes have their own licences. See [LICENCES.md](LICENCES.md).

Prefer a runtime that runs on this PC and downloads its model when the user asks. Keep it off by default.

## 3. The hub (optional)

The hub is another of your own machines that answers for this one. It is a stub until you give it a `send` function. For example, a call over your own private network to a machine you run at home:

```js
createHubProvider({
  send: async ({ system, prompt }) => {
    // call your hub over your own private network and return its text
    return 'answer from the hub';
  },
});
```

Rules for a hub:

- Only reach it over a network you control. Do not expose it to the open internet.
- Give it a timeout. A hub that does not answer must fall through to the next brain.
- It sees the full prompt, including the personality and the memories. Only connect a machine you trust with that.

## Add a new brain id

The three built-in ids are checked in more than one place. A new id needs all of these:

1. `main.js`: add the id to the list in `normalize()` (`brainOrder` filter) and to `DEFAULTS.brainOrder` if it should be on by default.
2. `main.js`: add the provider to `createRouter({ providers: [...] })` in `buildAssistant()`.
3. `src/renderer.js`: add a label to `BRAIN_LABEL` so the Settings page shows it, and a face mood to `FACE_BRAIN`.

Without step 1, the setting is dropped when the app saves. Without step 2, the router never sees the brain.

## Test a brain

```powershell
cd template-assistant
npm test
```

`test/router.test.js` covers fall-through and the empty-answer case. `test/claude-cli.test.js` covers the spawn safety rules. Add your own test with a fake brain that throws, and check that the next one answers.

## Checklist

- [ ] The brain's `available()` is cheap and never throws.
- [ ] `ask()` times out and never hangs the app.
- [ ] A failed brain falls through to the next one.
- [ ] Its licence is checked, if it bundles any code or model.
- [ ] You know what leaves the PC, and you have told the user.
