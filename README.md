# hari-app-kit

Built by Hari - MIT License

Shared building blocks for every app Built by Hari. Plan: [docs/DESIGN.md](docs/DESIGN.md).

| Piece | Where |
|---|---|
| Auto-updater (GitHub Releases, Stable + Beta, quiet, Game Mode pause) | `packages/updater` |
| Shared electron-builder config (NSIS per-user, portable zip, mac universal, unsigned) | `packages/electron-builder-base` |
| Local build + scan scripts | `scripts/build.ps1`, `scripts/scan.ps1` |
| Pipeline documentation (reusable workflows; **GitHub Actions is disabled**, nothing runs on GitHub) | `.github/workflows/` |
| Starter app (becomes `hari-app-template`) | `template/` |

## Use the updater

```js
const { createUpdater } = require('@builtby-hari/updater');
const updater = createUpdater({ beta: false, logFile: path.join(app.getPath('userData'), 'logs', 'updater.log') });
updater.on('update-ready', ({ version }) => showBadge(version)); // installs on next launch
if (app.isPackaged) updater.start();   // check now, then every 6 h
updater.setPaused(true);               // Game Mode on: no download, no install
updater.setBeta(true);                 // Settings > Beta opt-in (channel "beta")
// Add-on: a second, independent instance from its own repo
createUpdater({ owner: 'builtby-hariAI', repo: 'HariAI' });
```

Add `electron-updater` to the app's dependencies and a `repository` field to package.json (the update repo).

## Build locally

```powershell
npm test                                   # unit tests
scripts/build.ps1 -AppDir template -Kind beta   # Setup.exe + portable zip + beta.yml in template/dist (mac: dmg + zip, run on a Mac)
scripts/scan.ps1 -WordsFile C:\private\words.txt   # gitleaks + forbidden words
```

Beta versions are `x.y.z-beta.N`; stable is `-Kind stable -Version x.y.z`. Bump package.json to the next version after each stable release. The build writes `latest*.yml` and `beta*.yml`; upload all files to a GitHub Release by hand (`gh release create`, `--prerelease` for betas). The reusable workflows in `.github/workflows/` describe the same pipeline if Actions is ever re-enabled.

## Start a new app

Copy `template/`, rename it in `package.json` and `electron-builder.yml` (`appId: com.builtbyhari.<app>`), point `extends` at `node_modules/@builtby-hari/electron-builder-base/...`. The template has RAM-lean defaults (one window, backgroundThrottling, sandbox, no devtools in production), a "Built by Hari" footer controlled by a setting, and a fixed About text.

First run on unsigned builds: Windows "More info > Run anyway"; Mac right-click > Open.
