# hari-app-kit

Built by Hari - MIT License

[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)
[![Language: JavaScript](https://img.shields.io/badge/language-JavaScript-yellow)](packages)
[![Node >=18](https://img.shields.io/badge/node-%3E%3D18-339933)](packages/updater/package.json)
[![Kit version 0.3.0](https://img.shields.io/badge/kit-v0.3.0%20(pre--1.0)-orange)](package.json)
[![Spec v1](https://img.shields.io/badge/spec-v1-informational)](spec/README.md)
[![CI: none, tests run locally](https://img.shields.io/badge/CI-none%20(local%20tests)-lightgrey)](CONTRIBUTING.md#run-the-tests)

**Shared building blocks for the apps Built by Hari (PC Manager and HariAI): Node packages, an Electron starter app, and a written protocol spec with golden fixtures. It is for developers building those apps on Windows (Electron + Node) or porting them to Apple (native Swift).**

Plan: [docs/DESIGN.md](docs/DESIGN.md).

## Quick links

| Where | What you find |
|---|---|
| [Specs](spec/README.md) | Formats and protocols shared by Node and Swift, with fixtures |
| [Packages](#packages) | What each package does and its status |
| [Roadmap and progress](docs/STATUS.md) | Item-by-item progress with evidence |
| [Architecture](docs/ARCHITECTURE.md) | Layers, devices, sync handshake (diagrams) |
| [Contributing](CONTRIBUTING.md) | Repo layout, tests, spec-change rules, PR flow |
| [Security](SECURITY.md) | How to report a vulnerability privately |
| [Issues](https://github.com/builtby-hariAI/hari-app-kit/issues) | Bugs, feature requests, spec changes |
| [Pull requests](https://github.com/builtby-hariAI/hari-app-kit/pulls) | Open changes |
| [Releases](https://github.com/builtby-hariAI/hari-app-kit/releases) | Tagged kit versions |

## At a glance

```mermaid
flowchart TD
  spec["spec/ (formats, schemas, fixtures)"]
  pkgs["packages/ (Node)"]
  tpl["template/ (Electron starter)"]
  scripts["scripts/ (test, scan, build, release)"]
  win["Windows apps: PC Manager, HariAI (Electron + Node)"]
  apple["Apple apps: PC Manager, HariAI (native Swift)"]
  newapp["New app (hari-app-template)"]

  spec -->|"fixtures the Node code must pass"| pkgs
  spec -->|"same fixtures, Swift test suite"| apple
  pkgs -->|"vendored copy (vendor-into.ps1)"| win
  pkgs --> tpl
  tpl -->|"copy and rename"| newapp
  scripts -->|"test, scan, build, release"| win
```

The two stacks share **formats and protocols, not code**. Windows apps take a tagged copy of the packages into `vendor/hari-app-kit/` ([docs/USING-THE-KIT.md](docs/USING-THE-KIT.md)). Apple apps implement the same spec in Swift and must pass the same fixtures. More in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Packages

| Package | What it does | Status |
|---|---|---|
| [`updater`](packages/updater) | Quiet auto-updater from GitHub Releases, Stable and Beta, Game Mode pause, Ed25519-signed manifests | ✅ 17 tests (1 fails on Linux, see [STATUS](docs/STATUS.md#known-issues)) |
| [`electron-builder-base`](packages/electron-builder-base) | Shared electron-builder config: NSIS per-user, portable zip, mac universal, unsigned | ✅ config, no tests |
| [`local-api-base`](packages/local-api-base) | 127.0.0.1 HTTP API base: bearer token, Host/Origin checks, discovery file, client | ✅ 4 tests |
| [`ui`](packages/ui) | First run, Settings, update badge, report, Hari Signature theme | ✅ 7 tests, [API.md](packages/ui/API.md) |
| [`nearby`](packages/nearby) | AirDrop-style sharing: LocalSend v2 + Taildrop, drop-zone UI | ✅ 41 tests (1 Windows-only skip) |
| [`face`](packages/face) | `<hari-face>` robot face element, 4 styles, 5 states, no dependencies | ✅ 9 tests, 🟡 Swift port is notes only |
| [`brand`](packages/brand) | App icons, tray icons and favicons for HariAI and PC Manager | ✅ rendered sets in `out/`, no tests |
| [`template/`](template) | Electron starter app (becomes `hari-app-template`) | ✅ 1 test |

Demos: [`packages/ui/demo.html`](packages/ui/demo.html), [`packages/face/demo.html`](packages/face/demo.html), [`packages/nearby/ui/demo.html`](packages/nearby/ui/demo.html). Open them from a local checkout; there is no hosted demo.

## Progress

Full table with evidence: [docs/STATUS.md](docs/STATUS.md). Legend: ✅ done and tested, 🟡 partial or not verified by tests, ⬜ not started.

| Area | Done | Progress |
|---|---|---|
| Spec v1 (formats, protocols, fixtures) | 12 ✅, 3 🟡, 3 ⬜ | 75% |
| Node packages | 12 ✅, 2 🟡, 2 ⬜ | 81% |
| Template and scripts | 3 ✅, 7 🟡, 3 ⬜ | 50% |
| **Overall** | 27 ✅, 12 🟡, 8 ⬜ | **70%** |

Not started yet: the sync-session forms of `caps` and `brain-req` (specified, no code), LAN mode bound to the private address only, the `GET /v1/game_mode` pass-through in HariAI, the Swift kit (`swift/`, `template-swift/`) and `build-mac.sh`.

## How to use each package

| Package | Usage |
|---|---|
| `packages/updater` | `createUpdater({owner, repo, publicKey}).start()`; releases are signed, see [docs/UPDATE-SIGNING.md](docs/UPDATE-SIGNING.md) |
| `packages/electron-builder-base` | `extends` it from the app's `electron-builder.yml` |
| `packages/local-api-base` | `createLocalApi({appName, dataDir}).get('ping', fn).start()`; `findApp(name)` and `call(name, 'GET', route)` to reach another app |
| `packages/ui` | link `theme/hari-signature.css` + `ui.css`, then `mount(el, {api})`; see [API.md](packages/ui/API.md) |
| `packages/nearby` | `createNearby({name, onIncoming}).start()`; UI: `mountNearby(el, backend)`; see [spec/nearby.md](spec/nearby.md) |
| `packages/face` | `import './face.js'` then `<hari-face state="listening">`; Swift notes in [SWIFT-PORT.md](packages/face/SWIFT-PORT.md) |
| `packages/brand` | copy from `out/<app>/`; rebuild with `npm run build -w @hari/brand` (needs Electron) |
| `spec/` | `node --test spec/test/spec.test.js`; start at [spec/README.md](spec/README.md) |
| `template/` | copy it, see "Start a new app" |
| `scripts/` | `npm test`, `scripts/scan.ps1`, see "Build locally" |
| `docs/` | Plan, conventions, [USING-THE-KIT.md](docs/USING-THE-KIT.md); read in that order |

GitHub Actions is not used; nothing runs on GitHub. The workflows were removed in commit `221c160`; tests, scan, build and release run on each machine with the scripts in `scripts/`.

## Use the updater

```js
const { createUpdater } = require('@builtby-hari/updater');
const updater = createUpdater({
  owner: 'builtby-hariAI', repo: 'my-app',
  publicKey: 'BASE64_ED25519_PUBLIC_KEY',   // from scripts/gen-update-key.js; updates failing the signature are refused
  currentVersion: app.getVersion(), beta: false,
  logFile: path.join(app.getPath('userData'), 'logs', 'updater.log'),
});
updater.on('update-ready', ({ version }) => showBadge(version)); // installs on next launch
if (app.isPackaged) updater.start();   // check now, then every 6 h
updater.setPaused(true);               // Game Mode on: no download, no install
updater.setBeta(true);                 // Settings > Beta opt-in (channel "beta")
// Add-on: a second, independent instance from its own repo
createUpdater({ owner: 'builtby-hariAI', repo: 'HariAI', publicKey: '...' });
```

Releases are signed: `scripts/release.ps1` needs `HARI_UPDATE_KEY_FILE` (the private key, kept outside the repo; back it up, losing it means no more updates).

Add `electron-updater` to the app's dependencies and a `repository` field to package.json (the update repo).

## Build locally

```powershell
npm test                                   # every package, explicit file lists (scripts/run-tests.js)
scripts/build.ps1 -AppDir template -Kind beta   # Setup.exe + portable zip + beta.yml in template/dist (mac: dmg + zip, run on a Mac)
scripts/scan.ps1 -NamesFile C:\private\words.txt   # gitleaks + forbidden words
```

Beta versions are `x.y.z-beta.N`; stable is `-Kind stable -Version x.y.z`. Bump package.json to the next version after each stable release. The build writes `latest*.yml` and `beta*.yml`; upload all files to a GitHub Release by hand (`gh release create`, `--prerelease` for betas).

## Start a new app

Copy `template/`, rename it in `package.json` and `electron-builder.yml` (`appId: com.builtbyhari.<app>`), point `extends` at `node_modules/@builtby-hari/electron-builder-base/...`. The template has RAM-lean defaults (one window, backgroundThrottling, sandbox, no devtools in production), a "Built by Hari" footer controlled by a setting, and a fixed About text.

First run on unsigned builds: Windows "More info > Run anyway"; Mac right-click > Open.

## License

MIT, see [LICENSE](LICENSE). Bundled Inter font: SIL OFL ([packages/ui/theme/fonts/OFL-Inter.txt](packages/ui/theme/fonts/OFL-Inter.txt)).
