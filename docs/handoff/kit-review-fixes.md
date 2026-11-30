<!-- Built by Hari - MIT License -->
# Kit review fixes: handoff (branch fix/kit-review)

## Done
- Updater: default 'error' listener (log + state 'error'), never throws unhandled; template fixed. State vocabulary now shared with the UI (`idle|checking|none|downloading|ready|paused|error`), channel `stable|beta` (`getChannel`, `setChannel`, `getState`, `onChange`, `createUpdatesApi(updater)`). Channel switch during a check re-checks; update announced while paused downloads on resume. Key test uses os.tmpdir() and always cleans up; `generate(folder, {insideGit})` is injectable.
- scan.ps1 / scan.sh: a missing name list exits 3 (`-AllowMissingNames` / `ALLOW_MISSING_NAMES=1` for a loud partial pass; release never uses it). New patterns: `*_TOKEN=`, `*_SECRET=`, `*_KEY=`, AWS, Stripe, Slack (token + webhook), private key blocks. Fixtures are built at run time in `scripts/test/scan.test.js`. release.ps1: key/clean-tree check up front, `--target <HEAD>`, dry run works without a key.
- Nearby: reserved names by the part before the first dot (also `CON .txt`, trailing dots/spaces, code-point truncation); `uniquePath` reserves with `wx` and numbers `(2),(3)...` (first collision is now `(2)`); Taildrop polling single-flight; no `onIncoming` hook = files kept in staging, `taildrop-pending` event, `acceptTaildrop()` / `discardTaildrop()`.
- One npm scope: `@builtbyhari/*`.

## NOT done yet (no spec text or fixtures changed, Swift must not assume them)
Item 4 of the task: S1-S6, S9, T1, T4, T5, L1, L2, UI1 (string ordering/length unit, secret-digit regex, whitespace collapse, conflict file name, settings tie-break, persona sync rule, undo kinds, GET /v1 shape, discovery `app` lowercase, pair-code 2 minutes). Also docs/USING-THE-KIT.md only has the scope rename so far.
