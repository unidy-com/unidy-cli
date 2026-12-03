#!/bin/sh
# Checks the helper's crates (CI and the release run it, on Linux x64): no known advisory, only
# the licences and the source deny.toml allows. cargo-deny and cargo-audit are downloaded at the
# versions named here and checked against these hashes before they run.
set -eu
CARGO_DENY_VERSION=0.22.1
CARGO_DENY_SHA256=13f7e825e9cb811c2f8de63f29b0f45851dfb53004029f0f2501af524728364d
CARGO_AUDIT_VERSION=0.23.0
CARGO_AUDIT_SHA256=4f01c74ed84b2dffd0b1d37012a62cdf2a92c96e25bdf8eec7fcc0d4d3eb7811

here=$(cd "$(dirname "$0")" && pwd)
tools=$(mktemp -d)
trap 'rm -rf "$tools"' EXIT
curl -sSfL -o "$tools/deny.tar.gz" "https://github.com/EmbarkStudios/cargo-deny/releases/download/${CARGO_DENY_VERSION}/cargo-deny-${CARGO_DENY_VERSION}-x86_64-unknown-linux-musl.tar.gz"
curl -sSfL -o "$tools/audit.tgz" "https://github.com/rustsec/rustsec/releases/download/cargo-audit%2Fv${CARGO_AUDIT_VERSION}/cargo-audit-x86_64-unknown-linux-musl-v${CARGO_AUDIT_VERSION}.tgz"
printf '%s  %s\n%s  %s\n' "$CARGO_DENY_SHA256" "$tools/deny.tar.gz" "$CARGO_AUDIT_SHA256" "$tools/audit.tgz" | sha256sum -c -
tar -xzf "$tools/deny.tar.gz" --strip-components=1 -C "$tools" --wildcards '*/cargo-deny'
tar -xzf "$tools/audit.tgz" --strip-components=1 -C "$tools" --wildcards '*/cargo-audit'
cd "$here"
"$tools/cargo-deny" --locked check
"$tools/cargo-audit" audit --deny warnings
