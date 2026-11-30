# hari-app-kit

Built by Hari - MIT License

Shared building blocks for every app Built by Hari. Plan: [docs/DESIGN.md](docs/DESIGN.md).

## Packages and pieces

| Package | Purpose | Usage |
|---|---|---|
| `packages/updater` | Quiet auto-updater from GitHub Releases (Stable and Beta, Game Mode pause) | `createUpdater({owner, repo, publicKey}).start()`; releases are signed, see [docs/UPDATE-SIGNING.md](docs/UPDATE-SIGNING.md) |
| `packages/electron-builder-base` | Shared electron-builder config (NSIS per-user, portable zip, mac universal, unsigned) | `extends` it from the app's `electron-builder.yml` |
| `packages/local-api-base` | 127.0.0.1 HTTP API base: bearer token, Host/Origin checks, discovery file so apps find each other | `createLocalApi({appName, dataDir}).get('ping', fn).start()`; `findApp(name)` and `call(name, 'GET', route)` to reach another app |
| `packages/ui` | First run, Settings, update badge, report, Hari Signature theme (grid, tokens, Inter bundled) | link `theme/hari-signature.css` + `ui.css`, then `mount(el, {api})`; see [API.md](packages/ui/API.md) |
| `packages/nearby` | AirDrop-style file sharing (LocalSend v2 + Taildrop) plus a drop-zone UI | `createNearby({name, onIncoming}).start()`; UI: `mountNearby(el, backend)`; see [spec/nearby.md](spec/nearby.md) |
| `packages/face` | `<hari-face>` robot face element (4 styles, 5 states, no dependencies) | `import './face.js'` then `<hari-face state="listening">`; Swift notes in `SWIFT-PORT.md` |
| `packages/persist` | Crash-safe local storage: atomic write, .bak recovery, CRC32 JSONL journal, single-writer lock, sealer hooks | `require('@builtbyhari/persist')`; see [packages/persist/README.md](packages/persist/README.md) and ADOPTION.md |
| `packages/setup` | Setup profile: versioned profile, Hari/Friend presets, `decide()` engine, conflicts, export/import (HMAC for anything that changes hub/role/transports/sync), wizard | `decide(profile, caps, peers)`; see [spec/setup-profile.md](spec/setup-profile.md) |
| `packages/usb` | One-click offline installer/updater USB stick for Windows (signature-checked, online path signed too, one run at a time) | `packages/usb/scripts/make-usb.ps1 -Target E:\`; tests: `usb.test.ps1` via `npm test` |
| `packages/e2e` | Playwright-Electron click-through harness (mock Ollama), local only | `npm run pcm -w @builtbyhari/e2e`; not part of `npm test` (needs the apps built) |
| `packages/brand` | App icons and favicons for HariAI and PC Manager (rendered sets in `out/`) | copy from `out/<app>/`; rebuild with `npm run build -w @builtbyhari/brand` (needs Electron) |
| `spec/` | Shared formats and protocols for Windows (Node) and Apple (Swift), with golden fixtures | `node --test spec/test/spec.test.js`; start at [spec/README.md](spec/README.md) |
| `template/` | Starter app (becomes `hari-app-template`) | copy it, see "Start a new app" |
| `scripts/` | `test.ps1`, `run-tests.js`, `scan.ps1`, `licence-check.js`, `build.ps1`, `vendor-into.ps1`, `release.ps1`, `release-mac.sh`, appcast tool, hook scripts | `npm test`, `scripts/scan.ps1`, see below |
| `docs/` | Plan, conventions, [USING-THE-KIT.md](docs/USING-THE-KIT.md) | read in that order |

GitHub Actions is disabled; nothing runs on GitHub (the reusable workflows only document the pipeline).

## Use the updater

```js
const { createUpdater } = require('@builtbyhari/updater');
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
node scripts/licence-check.js template        # production dependency licences (GPL/AGPL/LGPL/NC/unknown fail)
scripts/build.ps1 -AppDir template -Kind beta   # Setup.exe + portable zip + beta.yml in template/dist (mac: dmg + zip, run on a Mac)
scripts/scan.ps1 -NamesFile C:\private\words.txt   # gitleaks + forbidden words
```

Beta versions are `x.y.z-beta.N`; stable is `-Kind stable -Version x.y.z`. Bump package.json to the next version after each stable release. The build writes `latest*.yml` and `beta*.yml`; upload all files to a GitHub Release by hand (`gh release create`, `--prerelease` for betas). The reusable workflows in `.github/workflows/` describe the same pipeline if Actions is ever re-enabled.

## Start a new app

Copy `template/`, rename it in `package.json` and `electron-builder.yml` (`appId: com.builtbyhari.<app>`), point `extends` at `node_modules/@builtbyhari/electron-builder-base/...`. The template has RAM-lean defaults (one window, backgroundThrottling, sandbox, no devtools in production), a "Built by Hari" footer controlled by a setting, and a fixed About text.

First run on unsigned builds: Windows "More info > Run anyway"; Mac right-click > Open.
