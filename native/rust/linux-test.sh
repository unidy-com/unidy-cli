#!/bin/sh
# Builds and tests the Linux helper against a real Secret Service (gnome-keyring, unlocked, on a
# session bus of its own).
#
#   native/rust/linux-test.sh            in Docker, from any computer
#   native/rust/linux-test.sh here       on this Linux computer or CI runner (needs dbus and gnome-keyring)
set -eu
here=$(cd "$(dirname "$0")" && pwd)
if [ "${1:-}" = "here" ]; then
  cd "$here"
  exec dbus-run-session -- sh -euc '
    printf "test\n" | gnome-keyring-daemon --unlock --components=secrets >/dev/null
    UNIDY_TEST_KEYRING=1 cargo test --locked
  '
fi
exec docker run --rm --name unidy-cli-helper-test \
  -v "$here/..":/native:ro -v unidy-cli-helper-target:/target -v unidy-cli-helper-cargo:/usr/local/cargo/registry \
  -e CARGO_TARGET_DIR=/target -w /native/rust rust:1-bookworm sh -euc '
    apt-get update -qq >/dev/null && apt-get install -y -qq dbus gnome-keyring >/dev/null
    ./linux-test.sh here
  '
