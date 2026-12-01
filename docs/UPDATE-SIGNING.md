<!-- Built by Hari - MIT License -->
# Signed updates

GitHub Releases are not trusted on their own. Every release manifest (`latest.yml`, `beta.yml`, and the `-mac` / `-linux` variants) carries the sha512 of the installer; **we sign that manifest with our own Ed25519 key**. The app embeds the public key and refuses an update whose signature does not verify, **before** electron-updater downloads anything.

## What the app checks (`packages/updater`)

1. It fetches `<manifest>` and `<manifest>.sig` from the release tag `v<version>` (https, GitHub hosts only, 256 KB limit).
2. The signature must verify with the embedded public key.
3. The signed version must equal the announced version and be **newer** than the installed one (no downgrade, no replay of an old signed release).
4. Every sha512 electron-updater announced must appear in the signed manifest, so the file it downloads is the signed one.
5. **Expiry:** the signed manifest must carry `hariExpires` (an ISO time) and it must not have passed. `scripts/sign-update.js` adds it (`HARI_UPDATE_EXPIRY_DAYS`, default 90). A manifest with no or an unreadable expiry is refused, so an old signed manifest cannot be replayed forever and a frozen mirror stops working. Release at least every 90 days, or re-run `sign-update.js` on the latest manifest.
6. **No rollback:** a signed version that is not strictly newer than the installed one is always refused (and `allowDowngrade` is off).
7. **Key rotation:** a manifest may carry `hariNextKey` (base64 of the next 32-byte Ed25519 public key, `HARI_UPDATE_NEXT_KEY` when signing). Once such a manifest verified under a trusted key, the app also trusts the next key (remembered in `keysFile`, event `key-rotation`), so the old key can be retired without a new installer. Pass `keysFile` to `createUpdater` to remember it across restarts.
8. **Bound to app and channel:** the signed manifest carries `hariAppId` (default `owner/repo`, override with `appId` in `createUpdater` and `HARI_UPDATE_APP_ID` at signing) and `hariChannel` (`stable` for `latest*.yml`, `beta` for `beta*.yml`). A signature made for another app or the other channel is refused, so it cannot be replayed. `sign-update.js` refuses to run without `HARI_UPDATE_APP_ID`; `release.ps1` sets it from `-Repo`.
9. Only then `downloadUpdate()` runs. The USB launcher applies the same checks to online releases (signature, version, app id, channel, expiry, sha512) and uses hardcoded repositories, never the unsigned stick manifest. Any failure emits an `error` event with `code: 'UPDATE_SIGNATURE'` and nothing is downloaded or installed.

`createUpdater` throws if `publicKey`, `owner` or `repo` is missing. There is no silent unsigned mode (`insecureAllowUnsigned: true` exists for development only).

## One-time setup

```powershell
node scripts/gen-update-key.js D:\private\hari-keys
```

This writes `update-signing.key` (private) and `update-signing.pub` into the folder you choose and prints the public key. It **refuses a folder inside any git work tree**. Paste the public key into the app (`template/src/update-config.js`, `publicKey`).

## Each release

```powershell
$env:HARI_UPDATE_KEY_FILE = 'D:\private\hari-keys\update-signing.key'
scripts/release.ps1 -AppDir template -Kind stable     # runs scripts/sign-update.js, uploads manifests and .sig files
```

`release.ps1` stops if `HARI_UPDATE_KEY_FILE` is not set. The key path comes from the environment only and is never stored in the repo.

## Back up the key

**Losing the private key means no more updates:** installed apps only accept signatures from the key they embed, so the only way out would be asking every user to reinstall. Keep two offline copies (for example an encrypted USB stick and a password manager attachment), in different places. Never commit it, email it or put it in cloud storage you do not control. If it leaks, treat it as a break: ship a new build with a new public key by a channel users trust (a fresh installer), and stop signing with the old key.

## Signature format and minisign

Today the `.sig` file is the raw 64-byte Ed25519 signature in base64, over the exact manifest bytes. [minisign](https://jedisct1.github.io/minisign/) uses the same primitive (Ed25519, optionally over a BLAKE2b prehash) with a two-line `.minisig` file that adds a key id and a trusted comment. Moving to it would let anyone verify a release with the standard `minisign -V` tool and would sign the comment (a natural home for expiry). It is not done yet: it needs a BLAKE2b prehash and the key-id handling in `signature.js` and `sign-update.js` (about half a day, plus converting the existing key). Until then the format above is the contract.

## Still recommended

Windows code signing with `publisherName`, two-factor sign-in on the GitHub account, and a protected release process. The manifest signature covers a hijacked GitHub account; code signing covers SmartScreen and a stolen signing key.
