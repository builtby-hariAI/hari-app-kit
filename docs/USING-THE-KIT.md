<!-- Built by Hari - MIT License -->
# Using the kit in an app

An app does not depend on the kit over the network. It **vendors** a tagged kit version: a copy of the packages it needs, checked in under `vendor/hari-app-kit/`, with a note of the exact kit commit.

## 1. Pick a version

In a checkout of `hari-app-kit`, check out a tag (or the commit you want) with a clean tree:

```powershell
git -C G:\Developer\Projects\hari-app-kit checkout v0.3.1
```

## 2. Copy the packages you need

```powershell
G:\Developer\Projects\hari-app-kit\scripts\vendor-into.ps1 -Target G:\Developer\Projects\my-app `
  -Packages ui,updater,local-api-base -Spec
```

- `-Packages` takes folder names from `packages/` (`ui`, `updater`, `local-api-base`, `nearby`, `face`, `brand`, `electron-builder-base`, `persist`, `setup`; `usb` and `e2e` are tools, not vendored). Add `-Spec` for the formats and fixtures.
- Only tracked files are copied. Old copies of the same folders are replaced, nothing else in the app is touched.
- `vendor/hari-app-kit/KIT-VERSION.json` records the commit, tag, packages and date. Commit that file with the copy.
- `-WhatIf` shows what would happen. A dirty kit checkout is refused (the recorded commit would be a lie) unless `-Force`.

## 3. Use it

Point `package.json` at the vendored copy, for example:

```json
"dependencies": { "@builtbyhari/updater": "file:vendor/hari-app-kit/packages/updater" }
```

All packages share one npm scope, `@builtbyhari/*` (`brand`, `electron-builder-base`, `e2e`, `face`, `local-api-base`, `nearby`, `persist`, `setup`, `ui`, `updater`, `usb`). Main-process packages (`updater`, `local-api-base`, `nearby`) are CommonJS; renderer packages (`ui`, `face`, `brand`) are ES modules.

**Updates in an app:** the updater and the UI speak the same words. States: `idle`, `checking`, `none`, `downloading`, `ready`, `paused`, `error`. Channels: `stable`, `beta`. In the main process:

```js
const { createUpdater, createUpdatesApi } = require('@builtbyhari/updater');
const updater = createUpdater({ ...updateConfig, currentVersion: app.getVersion(), keysFile: path.join(userData, 'update-keys.json') });
const updates = createUpdatesApi(updater); // getState(), check(), onChange(cb), getChannel(), setChannel('stable' | 'beta')
```

Expose `updates` to the renderer as `api.updates` (see `packages/ui/API.md`) and forward the UI's channel choice with `updates.setChannel`. An `'error'` event can never throw unhandled: the updater always has a default listener (log, state `error`). Local API: `createLocalApi({ appName, dataDir, writeEnabled })` answers `GET /v1` with the spec shape and has `rotateToken()`.

Browser code links the files directly, for example `vendor/hari-app-kit/packages/ui/theme/hari-signature.css`. The README table lists what each package does and how to call it.

**Storage and setup:** use `@builtbyhari/persist` for every file the app must not lose (atomic write, .bak recovery, journal; see its ADOPTION.md). Use `@builtbyhari/setup` for the setup profile and `decide()`: Game Mode pause and light hold only the device's local AI, Claude-routed and hub chat continue; an imported setup that changes role, hub, transports or sync needs the pairing-key HMAC and an explicit confirm.

**Release gates:** `HARI_UPDATE_APP_ID` (owner/repo) must be set when signing: manifests are bound to the app and channel. `scripts/release-mac.sh` also checks that SUPublicEDKey in the built app equals the Sparkle signing key, that CFBundleVersion is greater than every build in the appcast, and keeps entitlements (`--entitlements FILE`).

**Nearby:** HTTPS only (an announced "http" is never followed), strict Content-Length, `stop()` cuts everything, `cancel(sessionId)` aborts an incoming transfer, `parseAddress` handles IPv6 and bad ports.

## 4. Update later

Check out the newer tag in the kit, run the same command again, review the diff in the app (`git diff vendor/`), run the app's tests, commit. Never edit files under `vendor/`: fix them in the kit and re-vendor, so every app stays on a known kit version.

## Before you ship

- Updates must be signed: generate the key once, embed the public key, sign each release. See [UPDATE-SIGNING.md](UPDATE-SIGNING.md).
- Run `npm test` and `scripts/scan.ps1` in the app.
