<!-- Built by Hari - MIT License -->
# Mac releases (Sparkle, no paid Apple account)

Windows updates are signed with our own Ed25519 key (`docs/UPDATE-SIGNING.md`). Mac apps use **Sparkle 2**, which has its own EdDSA (Ed25519) key. The two keys are unrelated: never reuse or copy one into the other.

What this gives you, and what it does not:

- Updates are authenticated by the Sparkle EdDSA signature on the `.zip`, so a hijacked download host cannot push a fake update.
- There is **no notarization** (that needs the paid Apple Developer Program). A fresh download is quarantined by Gatekeeper, so the first launch on any Mac needs **System Settings > Privacy & Security > Open Anyway** (scroll down, press it once, confirm). Updates installed by Sparkle itself are not re-quarantined.
- Code signing uses the ad-hoc identity (`-`) or your free "Apple Development" identity. Prefer the Apple Development identity and use the **same one every time**: with ad-hoc signing macOS may forget Microphone, Automation and Keychain permissions after each update.

## One-time setup on the Mac

1. **Get Sparkle's tools.** Build either app once (`swift build` in `PC-Manager/mac`, or Xcode for HariAI) so the Sparkle package is fetched. The tools are in `.build/artifacts/sparkle/Sparkle/bin` (Swift package) or inside the Sparkle package folder in Xcode's DerivedData. Export the folder:
   ```sh
   export SPARKLE_BIN="$PWD/.build/artifacts/sparkle/Sparkle/bin"
   ```
2. **Generate the key pair, once, ever:**
   ```sh
   "$SPARKLE_BIN/generate_keys"
   ```
   The private key goes into the Mac **login Keychain** (item "Sparkle EdDSA key"); the command prints the **public key** (base64, ~44 chars). It is not a secret.
3. **Back up the private key.** `"$SPARKLE_BIN/generate_keys" -x ~/Desktop/sparkle-private.key` exports it to a file. Put two copies somewhere offline and different (encrypted USB, password manager attachment), then delete the file from the Desktop. **Never** put it in a git repo, in chat, in email or in cloud storage. If you lose it, installed apps can never accept another update (they only trust the key they embed): users would have to reinstall. If it leaks, treat it like the Windows key: new key, fresh installer, stop signing with the old one.
4. **Set the public key and feed URL in both apps** (they ship as `REPLACE_ME` placeholders and the updater stays off until replaced):
   - `Info.plist` keys `SUPublicEDKey` (the public key) and `SUFeedURL` (for example `https://raw.githubusercontent.com/<owner>/<repo>/main/updates/appcast.xml`, or a GitHub Pages URL; it must be https and stable forever).
   - PC Manager: `ED_KEY=<public key> FEED_URL=<url> mac/build.sh`, or edit the two defaults at the top of `mac/build.sh`.
   - HariAI: add the same two keys to the Mac target's Info.plist in Xcode (or build settings `INFOPLIST_KEY_SUPublicEDKey` / `INFOPLIST_KEY_SUFeedURL`).
   - `release-mac.sh` refuses to continue if either value is missing or still contains `REPLACE_ME`.
5. **Tools:** Xcode command line tools, Node 20+, and `gh` logged in (`gh auth status`). Optional: `brew install gitleaks`.
6. **Pick the codesign identity** (optional): `security find-identity -v -p codesigning` lists "Apple Development: you@example.com (TEAMID)". Export `CODESIGN_IDENTITY="Apple Development: ..."`. Leave it unset for ad-hoc.

## Each release

The Windows and Mac sides add files to the **same GitHub draft release** named by the tag `vX.Y.Z`. Whoever finishes second publishes it.

1. Bump the version in the app (`CFBundleShortVersionString` must equal the tag without the `v`; raise `CFBundleVersion` too, because Sparkle compares that number).
2. Write the release notes (`notes.md`: lines starting with `- ` become a list).
3. Dry run (builds, signs, packages, updates a **copy** of the appcast under `dist-mac/`, uploads nothing):
   ```sh
   export SPARKLE_BIN=... CODESIGN_IDENTITY=...
   # PC Manager (Swift package, its own build script produces the .app)
   scripts/release-mac.sh v0.2.0 --repo owner/PC-Manager --name "PC Manager" \
     --build-cmd mac/build.sh --app "mac/dist/PC Manager.app" --notes notes.md
   # HariAI (Xcode project)
   scripts/release-mac.sh v1.3.0 --repo owner/HariAI --name "HariAI" \
     --project apple/HariAI.xcodeproj --scheme HariAI --notes notes.md
   ```
   Add `--kind beta` for a beta (the item gets `<sparkle:channel>beta</sparkle:channel>`, and the release should be a prerelease). Run it from the app's repo, with the kit scripts copied in (`scripts/vendor-into.ps1` / the kit's `scripts/*.sh`), because it tests, scans and updates `updates/appcast.xml` of the repo it runs in.
4. Read the output: universal check (arm64 and x86_64), signature verified, SHA-256 list, and the printed plan.
5. Real run: same command plus `--publish`. It uploads the `.zip`, `.dmg` and `SHA256SUMS-mac.txt` to the draft (`gh release upload --clobber`) and copies the new appcast to `updates/appcast.xml`. It does **not** publish the release and does not push.
6. Check that the draft has both sides' files, then publish it: `gh release edit vX.Y.Z --draft=false`.
7. **Only now** commit and push `updates/appcast.xml`. If the feed goes live before the release is public, clients see an update whose download is a 404.
8. Test from an older build: Check for Updates should offer the new version; a beta build with "Get beta updates" on should also see beta items.

### Order with the Windows side

```text
Windows:  scripts/release.ps1 -AppDir template -Kind stable -Publish   -> gh release create vX.Y.Z --draft ...
Mac:      scripts/release-mac.sh vX.Y.Z ... --publish                  -> gh release upload vX.Y.Z ... --clobber
Either:   gh release edit vX.Y.Z --draft=false                         (whoever finishes second)
```

If the Mac finishes first there is no draft to upload to; create it empty (`gh release create vX.Y.Z --draft --title vX.Y.Z --repo owner/name`) and let Windows upload with `gh release upload`. File names never collide (`*-mac.zip`, `*-mac.dmg`, `SHA256SUMS-mac.txt` versus the Windows `.exe`, `latest.yml`, `SHA256SUMS.txt`).

## Licences (Sparkle)

Sparkle's `LICENSE` is not one short MIT text: it also lists code bundled in Sparkle. Do not assume "the licence is in Sparkle.framework". `release-mac.sh` copies the full file into `Contents/Resources/Licenses/Sparkle-LICENSE.txt` (plus a `THIRD-PARTY-NOTICES.txt` from the repo root, if present) before signing, and stops if it cannot find it: set `SPARKLE_LICENSE` to the `LICENSE` file from the Sparkle package. The app's **About screen must embed the full text too** (or open that bundled file), not just name Sparkle. The script also runs `scripts/licence-check.js` as a gate when that file exists (TODO: it lands with `fix/kit-review`; until then it prints a notice and skips).

## The appcast tool

`scripts/appcast/appcast.js` has no dependencies and is used by `release-mac.sh`, but works alone:

```sh
node scripts/appcast/appcast.js add --appcast updates/appcast.xml --version 1.2.0 --channel stable \
  --url https://github.com/o/r/releases/download/v1.2.0/App-1.2.0-mac.zip --file App-1.2.0-mac.zip \
  --sign-output "$("$SPARKLE_BIN/sign_update" App-1.2.0-mac.zip)" --notes-file notes.md --min-os 13.0
node scripts/appcast/appcast.js validate updates/appcast.xml
node --test scripts/appcast/
```

- Stable items have no channel element (everyone sees them); Beta items carry `sparkle:channel` = `beta`. The same version may exist once per channel, and re-adding a version replaces it.
- Each item has `minimumSystemVersion`, release notes (CDATA), and an enclosure with `length` (the real file size) and `sparkle:edSignature`.
- `validate` checks well-formedness, the Sparkle namespace, https URLs, positive length, a 64-byte base64 signature, version/channel uniqueness and pubDate.
- The root `npm test` does not run these tests (it only covers `packages/`, `template/`, `spec/`); `release-mac.sh` runs them, or run the command above.

## If something goes wrong

- *"sign_update" asks for the key / says none found:* the key is not in this Mac's login Keychain. Restore from your backup with `generate_keys -f <file>`; do not generate a new one (that would orphan installed apps).
- *Updater says the signature is wrong:* the zip was changed after signing (re-zipped, or re-uploaded from another build). Re-run so the signature and upload come from the same file.
- *Permissions reset after an update:* the codesign identity changed. Use one Apple Development identity consistently.
