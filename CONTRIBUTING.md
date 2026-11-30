<!-- Built by Hari - MIT License -->
# Contributing

Thanks for helping. This page covers the repo layout, how to run the tests, the rules for changing the spec, and the branch and PR flow. Design decisions live in [docs/DESIGN.md](docs/DESIGN.md).

## Repo layout

```text
hari-app-kit/
  spec/          formats and protocols (.md), messages.schema.json, tools.json
    fixtures/    golden JSON files both stacks must reproduce
    test/        spec.test.js (runs every fixture) and ref.js (reference rules)
    tools/       gen-handshake-fixture.js
  packages/      Node packages (npm workspaces)
    updater/  electron-builder-base/  local-api-base/  ui/  nearby/  face/  brand/
  template/      Electron starter app (becomes hari-app-template)
  scripts/       run-tests.js, test, scan, build, ram-check, release, vendor-into, hooks
  locales/       en.json (all UI text)
  docs/          DESIGN, CONVENTIONS, USING-THE-KIT, UPDATE-SIGNING, ARCHITECTURE, STATUS
```

## Requirements

- Node 18 or newer (`engines` in `packages/updater` and `packages/nearby`).
- Tests use only `node:test` and Node built-ins, so `npm test` works without `npm install`.
- Building apps needs Electron and electron-builder (`template/package.json`). `packages/brand` rebuilds need Electron.
- Windows scripts are PowerShell (`*.ps1`); the Mac twins are `*.sh`.

## Run the tests

There is no CI; GitHub Actions is not used. Tests run on your machine.

| Command | What it runs |
|---|---|
| `npm test` | `scripts/run-tests.js`: every package, `template/` and `spec/`, with explicit file lists |
| `node --test spec/test/spec.test.js` | Only the spec fixtures |
| `node --test test/*.test.js` (inside a package) | One package |
| `scripts/test.ps1` (Windows) or `scripts/test.sh` (Mac) | `npm test` plus script syntax checks; `test.sh` also runs `xcodebuild test` when `XCODE_SCHEME` is set |
| `scripts/scan.ps1` or `scripts/scan.sh` | gitleaks (if installed), your private name list, secret patterns |

Prefer `npm test` from the root: some package `test` scripts list files by hand (for example `packages/nearby` leaves out `security.test.js`).

The handshake fixture is also checked against the real sync code in HariAI when it is on disk. Set `HARI_SYNC_DIR` to that `services/sync` folder; otherwise that test is skipped and `spec/test/ref.js` is the check.

### Pre-push hook

```sh
scripts/install-hooks.sh        # Mac / Linux
scripts/install-hooks.ps1       # Windows
```

This sets `core.hooksPath` to `scripts/hooks`. The `pre-push` hook runs the test script and the scan before every push.

## Changing the spec

From [spec/README.md](spec/README.md):

1. **A spec change is its own commit.** Do not mix it with package or app code.
2. **Fixtures change in the same commit** as the text, and `messages.schema.json` or `tools.json` too when a message or tool changes.
3. **Both test suites must stay green** before it merges: the Node suite here and the Swift suite in the Apple apps.
4. **Versioning:** everything is spec 1. Additions old code can ignore keep the number. A change old code cannot handle raises it, and the protocol string with it (`hariai-sync/1` becomes `hariai-sync/2`).
5. **Mark unimplemented parts** as **spec addition** in the text until code exists.
6. **The handshake fixture is generated**, not hand-edited: `node spec/tools/gen-handshake-fixture.js <path/to/services/sync/crypto.js>`. It uses fixed **test** keys only.
7. **No personal data** in `spec/`. The spec test scans for it, and the repo is public.

Open a [spec change issue](https://github.com/builtby-hariAI/hari-app-kit/issues/new?template=spec_change.md) first for anything that changes a wire format.

## Code rules

- Every source file starts with the header `Built by Hari - MIT License` where the format allows.
- UI text goes in `locales/en.json`; use `t('key', {vars})`.
- Never commit personal data, keys, tokens, logs, voice samples or a `persona.md` / `personality.md`.
- Nothing listens on `0.0.0.0`. Network features are off by default.
- Keep packages dependency-free where possible (Node built-ins).

## Branches and pull requests

The history follows this flow ([DESIGN.md](docs/DESIGN.md) section 11):

1. Branch from `main`, one branch per package or topic: `feat/<package>`, `fix/<package>`, `docs/<topic>`.
2. Make few, meaningful commits. Prefixes used so far: `feat(<package>):`, `fix(<package>):`, `docs:`, `spec v1:`.
3. Run `npm test` and the scan before you push (the pre-push hook does both).
4. Open a pull request into `main` and fill in the template. The lead reviews and merges.
5. Update [docs/STATUS.md](docs/STATUS.md) when an item changes state.

## Releases

Apps vendor a tagged kit version ([USING-THE-KIT.md](docs/USING-THE-KIT.md)); no tags are published on GitHub yet (30 Nov 2026). App releases are built and uploaded by hand with `scripts/release.ps1` / `scripts/release-mac.sh` and must be signed ([docs/UPDATE-SIGNING.md](docs/UPDATE-SIGNING.md)).

## Security

Do not open a public issue for a vulnerability. See [SECURITY.md](SECURITY.md).
