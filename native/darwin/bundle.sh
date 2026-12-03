#!/bin/sh
# Builds unidy-helper.app for one architecture.
#
#   native/darwin/bundle.sh <arm64|x86_64> <version> <out dir>
#
# Signed when UNIDY_SIGN_IDENTITY, UNIDY_TEAM_ID and UNIDY_PROFILE (a provisioning profile for
# com.unidy.cli.helper) are set: hardened runtime, a secure timestamp, and the keychain access group
# <team>.com.unidy.cli. Without them the bundle is signed ad hoc with no entitlement: it runs, and
# answers that the keychain is unavailable.
set -eu
arch=$1 version=$2 out=$3
here=$(cd "$(dirname "$0")" && pwd)
cd "$here"
swift build -c release --arch "$arch" >/dev/null
bin=$(swift build -c release --arch "$arch" --show-bin-path)/unidy-helper

app="$out/unidy-helper.app"
if [ -e "$app" ]; then
  echo "$app exists; give an empty folder." >&2
  exit 1
fi
mkdir -p "$app/Contents/MacOS"
cp "$bin" "$app/Contents/MacOS/unidy-helper"
sed "s/VERSION/$version/g" Info.plist >"$app/Contents/Info.plist"

if [ -n "${UNIDY_SIGN_IDENTITY:-}" ]; then
  : "${UNIDY_TEAM_ID:?}" "${UNIDY_PROFILE:?}"
  cp "$UNIDY_PROFILE" "$app/Contents/embedded.provisionprofile"
  entitlements="$out/entitlements.plist"
  sed "s/TEAMID/$UNIDY_TEAM_ID/g" entitlements.plist >"$entitlements"
  codesign --force --options runtime --timestamp --entitlements "$entitlements" --sign "$UNIDY_SIGN_IDENTITY" "$app"
  rm "$entitlements"
else
  codesign --force --sign - "$app"
fi
codesign --verify --strict "$app"
