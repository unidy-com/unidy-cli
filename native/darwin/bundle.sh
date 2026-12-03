#!/bin/sh
# Builds unidy-helper.app for one architecture.
#
#   native/darwin/bundle.sh <arm64|x86_64> <version> <out dir>
#
# Signed when UNIDY_SIGN_IDENTITY, UNIDY_TEAM_ID and UNIDY_PROFILE (a provisioning profile for
# com.unidy.cli.helper) are set: hardened runtime, a secure timestamp, and the keychain access group
# <team>.com.unidy.cli. Without them the bundle is signed ad hoc with no entitlement: it runs, and
# answers that the keychain is unavailable.
#
# UNIDY_STATEMENT_KEYS pins core's statement keys (base64 X9.63 P-256 points, separated by commas):
# the helper approves a change only when one of them signed its statement. Without it, the helper
# approves nothing.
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
keys=""
for key in $(echo "${UNIDY_STATEMENT_KEYS:-}" | tr ',' ' '); do
  case "$key" in *[!A-Za-z0-9+/=]*) echo "Not a base64 key: $key" >&2; exit 1 ;; esac
  keys="$keys<string>$key</string>"
done
sed -e "s/VERSION/$version/g" -e "s#STATEMENT_KEYS#$keys#" Info.plist >"$app/Contents/Info.plist"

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
