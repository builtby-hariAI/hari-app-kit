#!/bin/sh
# Built by Hari - MIT License
# Mac half of a release (twin of release.ps1): test -> scan -> build universal .app -> codesign (ad-hoc or free
# Apple Development identity, NO notarization) -> .zip + .dmg -> Sparkle EdDSA signature -> appcast -> upload PLAN.
# Everything local is safe to re-run. Nothing is uploaded unless --publish is given, and even then the GitHub
# release stays a DRAFT (whoever finishes second publishes it). The Sparkle private key is never read by this
# script: Sparkle's sign_update reads it from the Mac Keychain (see docs/MAC-RELEASE.md).
#
#   scripts/release-mac.sh vX.Y.Z --repo owner/name --name "App Name" BUILD-SOURCE [options]
#   BUILD-SOURCE: --app path/App.app | --scheme S [--project P.xcodeproj | --workspace W.xcworkspace]
#                 | --build-cmd CMD --app path/App.app   (CMD gets VERSION=<x.y.z> and must produce that .app)
#   options: [--kind stable|beta] [--notes notes.md] [--appcast updates/appcast.xml] [--min-os 13.0] [--skip-tests] [--publish]
#
# Environment:
#   SPARKLE_BIN            folder that contains Sparkle's sign_update (or SPARKLE_SIGN_UPDATE = full path to it). Required.
#   CODESIGN_IDENTITY      default "-" (ad-hoc). Or the exact name of your free "Apple Development: ..." identity;
#                          use the SAME identity every time so macOS keeps Microphone/Keychain permissions.
#   SPARKLE_LICENSE        Sparkle's full LICENSE file (auto-found next to SPARKLE_BIN if possible); copied into the app
#   DIST                output folder, default dist-mac
set -eu

die() { echo "release-mac: $*" >&2; exit 1; }
step() { printf '\n##### %s\n' "$*"; }

tag=""; repo=""; name=""; kind="stable"; app=""; scheme=""; project=""; workspace=""; build_cmd=""
notes=""; appcast="updates/appcast.xml"; min_os=""; skip_tests=0; publish=0; entitlements=""

while [ $# -gt 0 ]; do
  case "$1" in
    --repo) repo="${2:?--repo needs a value}"; shift 2 ;;
    --name) name="${2:?--name needs a value}"; shift 2 ;;
    --kind) kind="${2:?--kind needs a value}"; shift 2 ;;
    --app) app="${2:?--app needs a value}"; shift 2 ;;
    --scheme) scheme="${2:?--scheme needs a value}"; shift 2 ;;
    --project) project="${2:?--project needs a value}"; shift 2 ;;
    --workspace) workspace="${2:?--workspace needs a value}"; shift 2 ;;
    --build-cmd) build_cmd="${2:?--build-cmd needs a value}"; shift 2 ;;
    --notes) notes="${2:?--notes needs a value}"; shift 2 ;;
    --appcast) appcast="${2:?--appcast needs a value}"; shift 2 ;;
    --min-os) min_os="${2:?--min-os needs a value}"; shift 2 ;;
    --entitlements) entitlements="${2:?--entitlements needs a value}"; shift 2 ;;
    --skip-tests) skip_tests=1; shift ;;
    --publish) publish=1; shift ;;
    -h|--help) sed -n '2,19p' "$0"; exit 0 ;;
    -*) die "unknown option $1" ;;
    *) if [ -z "$tag" ]; then tag="$1"; shift; else die "unexpected argument $1"; fi ;;
  esac
done

[ -n "$tag" ] || die "usage: $0 vX.Y.Z --repo owner/name --name \"App\" ... (see header)"
case "$tag" in v[0-9]*) ;; *) die "tag must look like v1.2.3" ;; esac
case "$kind" in stable|beta) ;; *) die "--kind must be stable or beta" ;; esac
[ -n "$repo" ] || die "--repo owner/name is required (used for the appcast download URL)"
[ -n "$name" ] || die "--name is required"
[ "$(uname -s)" = "Darwin" ] || die "needs macOS (codesign, hdiutil, lipo)"
version="${tag#v}"

if [ -n "${SPARKLE_SIGN_UPDATE:-}" ]; then sign_update="$SPARKLE_SIGN_UPDATE"
elif [ -n "${SPARKLE_BIN:-}" ]; then sign_update="$SPARKLE_BIN/sign_update"
else die "set SPARKLE_BIN to Sparkle's bin folder (contains sign_update), e.g. .build/artifacts/sparkle/Sparkle/bin"; fi
[ -x "$sign_update" ] || die "sign_update not executable: $sign_update"

cd "$(dirname "$0")/.."
dist="${DIST:-dist-mac}"
identity="${CODESIGN_IDENTITY:--}"
slug="$(printf '%s' "$name" | tr -c 'A-Za-z0-9.' '-' | sed 's/--*/-/g; s/^-//; s/-$//')"
zip="$dist/$slug-$version-mac.zip"
dmg="$dist/$slug-$version-mac.dmg"

plist_get() { /usr/libexec/PlistBuddy -c "Print :$1" "$app/Contents/Info.plist" 2>/dev/null || true; }

# ---------------------------------------------------------------- 1. test + scan
if [ "$skip_tests" -eq 0 ]; then
  step "test"
  scripts/test.sh
  node --test scripts/appcast/
fi
step "scan"
scripts/scan.sh
step "licence check"
# Production dependency tree to audit: LICENCE_DIR (default template/; needs npm ci --omit=dev there). Hard gate.
node scripts/licence-check.js "${LICENCE_DIR:-template}" || die "licence check failed (see scripts/licence-allow.json for reviewed exceptions)"

# ---------------------------------------------------------------- 2. build
step "build"
rm -rf "$dist"; mkdir -p "$dist"
if [ -n "$scheme" ]; then
  [ -z "$app" ] || die "--scheme builds the app itself; do not also pass --app"
  set -- -scheme "$scheme" -configuration Release -destination 'generic/platform=macOS' \
    -derivedDataPath "$dist/derived" ARCHS="arm64 x86_64" ONLY_ACTIVE_ARCH=NO \
    MARKETING_VERSION="$version" CODE_SIGNING_ALLOWED=NO CODE_SIGN_IDENTITY=""
  [ -z "$project" ] || set -- -project "$project" "$@"
  [ -z "$workspace" ] || set -- -workspace "$workspace" "$@"
  xcodebuild "$@" build
  app="$(find "$dist/derived/Build/Products/Release" -maxdepth 1 -name '*.app' | head -n 1)"
  [ -n "$app" ] || die "xcodebuild produced no .app"
elif [ -n "$build_cmd" ]; then
  [ -n "$app" ] || die "--build-cmd needs --app (path of the .app it produces)"
  VERSION="$version" sh -c "$build_cmd"
fi
[ -d "$app" ] || die "app not found: ${app:-<none>} (pass --app, --scheme or --build-cmd)"

# Work on a copy so signing never touches the build output.
bundle="$dist/$(basename "$app")"
ditto "$app" "$bundle"
app="$bundle"

exe="$(plist_get CFBundleExecutable)"
[ -n "$exe" ] || die "Info.plist has no CFBundleExecutable"
archs="$(lipo -archs "$app/Contents/MacOS/$exe")"
case " $archs " in *" arm64 "*) ;; *) die "binary is not universal, missing arm64 (has: $archs)" ;; esac
case " $archs " in *" x86_64 "*) ;; *) die "binary is not universal, missing x86_64 (has: $archs)" ;; esac
got="$(plist_get CFBundleShortVersionString)"
[ "$got" = "$version" ] || die "CFBundleShortVersionString is '$got', expected $version"
for k in SUPublicEDKey SUFeedURL; do
  v="$(plist_get "$k")"
  [ -n "$v" ] || die "Info.plist is missing $k (set it in the app, see docs/MAC-RELEASE.md)"
  case "$v" in *REPLACE_ME*) die "$k still contains REPLACE_ME" ;; esac
done
build_no="$(plist_get CFBundleVersion)"
# The key the app will verify updates with must be the key that signs them: SUPublicEDKey in the BUILT app has to equal
# the public key of the private key sign_update will use (Keychain). Otherwise every user's update fails after publishing.
if [ -n "${SPARKLE_PUBLIC_KEY:-}" ]; then want_key="$SPARKLE_PUBLIC_KEY"
elif [ -n "${SPARKLE_BIN:-}" ] && [ -x "$SPARKLE_BIN/generate_keys" ]; then want_key="$("$SPARKLE_BIN/generate_keys" -p)"
else die "cannot learn the signing public key: set SPARKLE_PUBLIC_KEY, or SPARKLE_BIN with generate_keys inside"; fi
have_key="$(plist_get SUPublicEDKey)"
[ "$have_key" = "$want_key" ] || die "SUPublicEDKey in the app ($have_key) does not match the signing key's public key ($want_key); fix Info.plist before releasing"
echo "SUPublicEDKey matches the Sparkle signing key"
# Build numbers must increase monotonically across every release already in the appcast.
node scripts/appcast/appcast.js check-build --appcast "$appcast" --build "$build_no" || die "build number check failed"
[ -n "$min_os" ] || min_os="$(plist_get LSMinimumSystemVersion)"
[ -n "$min_os" ] || min_os="13.0"
echo "built $app  archs: $archs  version: $version  build: $build_no  min macOS: $min_os"

# Ship Sparkle's FULL licence text (its LICENSE also lists bundled third-party code) inside the app, before
# signing, because the signature seals Resources. The About screen must embed the same full text.
lic=""
for c in "${SPARKLE_LICENSE:-}" "${SPARKLE_BIN:-}/../LICENSE" "${SPARKLE_BIN:-}/../../LICENSE"; do
  if [ -n "$c" ] && [ -f "$c" ]; then lic="$c"; break; fi
done
[ -n "$lic" ] || die "Sparkle LICENSE not found: set SPARKLE_LICENSE to the LICENSE file from the Sparkle package"
mkdir -p "$app/Contents/Resources/Licenses"
cp "$lic" "$app/Contents/Resources/Licenses/Sparkle-LICENSE.txt"
if [ -f THIRD-PARTY-NOTICES.txt ]; then cp THIRD-PARTY-NOTICES.txt "$app/Contents/Resources/Licenses/"; fi
echo "licences bundled in Contents/Resources/Licenses"

# ---------------------------------------------------------------- 3. codesign (no notarization)
step "codesign (identity: $identity)"
list="$dist/.sign-list"
# Deepest paths first, so nested helpers are signed before whatever contains them.
find "$app/Contents" \( -name '*.xpc' -o -name '*.app' -o -name '*.framework' -o -name '*.dylib' -o -name 'Autoupdate' -o -name 'Updater' \) \
  -not -path '*/Headers/*' |
  awk '{ print length($0) "\t" $0 }' | sort -rn | cut -f2- > "$list"
# Re-signing with --force drops entitlements unless told otherwise: nested code keeps what it had
# (--preserve-metadata=entitlements), and the main app gets --entitlements FILE when one is given.
sign() {
  if [ "$identity" = "-" ]; then codesign --force --sign - --timestamp=none --preserve-metadata=entitlements "$@"
  else codesign --force --sign "$identity" --timestamp --preserve-metadata=entitlements "$@"; fi
}
while IFS= read -r item; do sign "$item"; done < "$list"
if [ -n "$entitlements" ]; then
  [ -f "$entitlements" ] || die "entitlements file not found: $entitlements"
  sign --entitlements "$entitlements" "$app"
else
  sign "$app"
fi
rm -f "$list"
codesign --verify --deep --strict --verbose=2 "$app"
if [ -n "$entitlements" ]; then
  codesign -d --entitlements :- "$app" 2>/dev/null | grep -q "<key>" || die "entitlements were lost while signing $app"
fi
echo "Not notarized: on another Mac the first launch needs System Settings > Privacy & Security > Open Anyway."

# ---------------------------------------------------------------- 4. zip + dmg + checksums
step "package"
ditto -c -k --keepParent "$app" "$zip"
stage="$dist/dmg-stage"
mkdir -p "$stage"
ditto "$app" "$stage/$(basename "$app")"
ln -s /Applications "$stage/Applications"
hdiutil create -volname "$name" -srcfolder "$stage" -ov -format UDZO "$dmg" > /dev/null
rm -rf "$stage"
( cd "$dist" && shasum -a 256 "$(basename "$zip")" "$(basename "$dmg")" | tee SHA256SUMS-mac.txt )

# ---------------------------------------------------------------- 5. Sparkle signature + appcast
step "Sparkle EdDSA signature (the private key is read from your Keychain by sign_update)"
sign_out="$("$sign_update" "$zip")"
printf '%s\n' "$sign_out"

feed="$dist/appcast.xml"
if [ -f "$appcast" ]; then cp "$appcast" "$feed"; fi
set -- add --appcast "$feed" --version "$version" --channel "$kind" --min-os "$min_os" \
  --url "https://github.com/$repo/releases/download/$tag/$(basename "$zip")" \
  --file "$zip" --sign-output "$sign_out" --app-title "$name" --title "$name $version"
if [ -n "$build_no" ]; then set -- "$@" --build "$build_no"; fi
if [ -n "$notes" ]; then set -- "$@" --notes-file "$notes"; fi
node scripts/appcast/appcast.js "$@"
node scripts/appcast/appcast.js validate "$feed"

# ---------------------------------------------------------------- 6. plan / publish
step "Plan (Mac side)"
echo "gh release upload $tag \"$zip\" \"$dmg\" \"$dist/SHA256SUMS-mac.txt\" --clobber --repo $repo"
echo "cp \"$feed\" \"$appcast\" && git add \"$appcast\" && git commit -m \"appcast: $name $version ($kind)\"   # then push so the feed URL serves it"
echo "Whoever finishes second (Windows or Mac): gh release edit $tag --draft=false --repo $repo"
echo "Push the appcast only AFTER the release is published, or clients get a 404 on the enclosure."

if [ "$publish" -eq 1 ]; then
  step "--publish given: uploading to the draft release"
  command -v gh > /dev/null 2>&1 || die "gh not installed"
  gh release upload "$tag" "$zip" "$dmg" "$dist/SHA256SUMS-mac.txt" --clobber --repo "$repo"
  mkdir -p "$(dirname "$appcast")"
  cp "$feed" "$appcast"
  echo "Uploaded. $appcast updated in the working tree: review, commit and push it yourself, then publish the draft."
else
  echo
  echo "DRY RUN: nothing uploaded, $appcast untouched (new feed is $feed). Re-run with --publish only when Hari says so."
fi
