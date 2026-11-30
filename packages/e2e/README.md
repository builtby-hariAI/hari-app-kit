# @builtbyhari/e2e

Local click-through tests for the Electron apps, so a Beta is checked without anyone clicking.
Built by Hari - MIT License.

- Uses `playwright-core` only (no browser downloads). It drives the app's OWN Electron binary, found in that app's `node_modules`.
- LOCAL only. Ollama is mocked (`mock-ollama.js`, 127.0.0.1, random port). Nothing touches real user data: every run uses a temp profile (`--user-data-dir` plus the app's env hook) that is deleted afterwards.

## Run

    npm install
    node run.js scenarios/pcm.js              # PCM_DIR=<app dir> to override
    node run.js scenarios/hariai.js           # HARIAI_DIR=<app dir> to override
    node run.js scenarios/pcm.js --ram 10     # shorten the RAM wait

Output: `out/<scenario>-<time>/` with numbered PNGs and `report.md`. Exit code 1 on any failed step.

## Scenario format

A JS module: `{ name, appDir, setup?(ctx), teardown?(ctx), env?(ctx), steps: [...] }`. Steps:
`{click:{role,name|text|label|css}}`, `{type:{css|label|placeholder, text}}`, `{press}`, `{expect:{...}}`,
`{expectNumber:{...}}` (element text contains a digit), `{screenshot:'name'}`, `{wait:ms}`, `{ram:seconds}`
(sum of working set over the whole process tree; shared pages are counted per process, so it overstates),
`{fn:async(ctx,page,app)=>{}}`. Add `label`, `timeout`, `soft:true` as needed.

## App hooks used

- PC Manager: `PCM_USER_DATA` (profile), `PCM_SKIP_FIRSTRUN=1`. Both exist.
- HariAI: `HARIAI_USER_DATA` (profile), `HARIAI_OLLAMA_HOST` (mock server). Both exist.

## Notes / gaps

- HariAI has no hook to preset the chosen model: with a fresh profile `aiModelId` is empty, so the scenario picks the mock model in the picker (`#ch-model`) before sending. A `HARIAI_MODEL` env or a seeded settings file would make this cleaner.
- HariAI's "skip to chat" is the top "Chat" nav button; there is no dedicated Skip control in first-run.
- PC Manager's first CPU reading can be `--` for a moment; the step polls until it shows a digit.
- Stable ids used: PCM `#cpu-n`, `#theme`, `#prefs`; HariAI `#ch-model`, `#ch-input`. Renaming them breaks the scenarios.
