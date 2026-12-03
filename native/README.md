# The native helpers

One small helper per platform gives `unidy` the keychain, a key that never leaves the computer,
the computer's own check of the person and the clipboard. What they answer: [PROTOCOL.md](PROTOCOL.md).

| Platform | Source | Packages |
|---|---|---|
| macOS | `darwin/` (Swift, Apple's frameworks only) | `@unidy/cli-darwin-arm64`, `@unidy/cli-darwin-x64` |
| Windows | `rust/` (Rust, Microsoft's `windows` crate) | `@unidy/cli-win32-x64`, `@unidy/cli-win32-arm64` |
| Linux | `rust/` (Rust; the Secret Service over D-Bus) | `@unidy/cli-linux-x64`, `@unidy/cli-linux-arm64` |

`vectors/protocol.json` holds the cases every helper answers alike; each helper's tests run them.

The macOS helper pins core's statement keys from `native/statement-keys`, committed and reviewed
like code, so an approval shows only words core signed. The release fails while that file is
empty. For development, `node scripts/statement-dev.mjs key` writes a local stand-in and prints its
path, for `UNIDY_STATEMENT_KEYS_FILE`. The Windows and Linux helper approves nothing, so it pins
none.

Each platform package is an optional dependency of `@unidy/cli`, pinned to the same version, so
npm installs only the one for the computer and builds nothing. `@unidy/cli` carries `helpers.json`,
the SHA-256 of every file of every platform package, and runs a helper only when each of its files
matches.

## macOS

```sh
cd native/darwin
swift test                                # the protocol, the keys, the clipboard on a private pasteboard
./bundle.sh arm64 0.0.0 <empty folder>    # unidy-helper.app, signed ad hoc
```

From the repository's root, `npm run helper:dev` builds it, packs it as the release does, writes
`helpers.json` and links the package into `node_modules`, so `unidy` and `test/helper-real.test.ts`
use it; `npm run helper:dev:clean` undoes it.

A build signed ad hoc runs, and answers `keychain: false`: the data-protection keychain needs the
access group, which only Unidy's signature and provisioning profile give. To use the keychain in
development, sign with an Apple Development certificate and a development profile for
`com.unidy.cli.helper` that lists this Mac:

```sh
UNIDY_SIGN_IDENTITY="Apple Development" UNIDY_TEAM_ID=<team> \
UNIDY_PROFILE=<path to .provisionprofile> npm run helper:dev
```

The release (`.github/workflows/release.yml`, job `helper-darwin`) signs with Developer ID,
notarizes and staples, in the `signing` environment. Its secrets: `MACOS_CERT_P12`,
`MACOS_CERT_PASSWORD`, `MACOS_PROFILE`, `NOTARY_KEY_P8`, `NOTARY_KEY_ID`, `NOTARY_ISSUER_ID`; its
variable `APPLE_TEAM_ID`.

### Checked by hand

The automatic tests never touch the person's clipboard or ask for Touch ID: these checks are made
by a person, on a Mac with the helper built and signed for the keychain (above), with
`UNIDY_STATEMENT_KEYS_FILE=$(node scripts/statement-dev.mjs key)` set when it is built.

```sh
node scripts/statement-dev.mjs approve "Share “Lease 2026” with Joseph García?"   # copy its line
native/.dev/out/cli-darwin-*/unidy-helper.app/Contents/MacOS/unidy-helper
{"id":1,"op":"approval.create","name":"check"}
<the line printed above>
{"id":3,"op":"approval.delete","name":"check"}
{"id":4,"op":"clipboard.copy","value":"MTIzNDU2","clearAfterSeconds":10}
```

1. The dialog names "Unidy" and shows "Share “Lease 2026” with Joseph García?" exactly; Cancel
   answers `denied`. The same line with one character of the statement changed answers
   `untrusted` and opens no dialog.
2. `123456` pastes; a clipboard manager that honours nspasteboard.org (Maccy, Raycast, Alfred)
   does not keep it; 10 seconds later the clipboard is empty, even after the helper has exited.
3. Copy something else within the 10 seconds: it stays.
4. On an iPhone or iPad signed in to the same Apple Account, with Handoff on, paste within the 10
   seconds: nothing of `123456` arrives.
5. Spotlight's clipboard history (macOS 26 and later) does not list `123456`.

## Windows and Linux

```sh
cd native/rust
cargo test --locked                       # the protocol and the shared cases, on any computer
cargo clippy --locked --all-targets -- -D warnings
./linux-test.sh                           # in Docker: the same, and a real Secret Service (gnome-keyring)
cargo check --locked --target x86_64-pc-windows-msvc   # from a Mac or Linux: the Windows code compiles
```

On Windows, `cargo test --locked` also keeps, reads and deletes a test item in the Credential
Manager and makes, uses and deletes a test key; on Linux it does so in the keyring only with
`UNIDY_TEST_KEYRING=1` (`./linux-test.sh here`). Neither opens a dialog or touches the clipboard.

`./audit.sh` (Linux x64, as CI and the release run it) checks the crates with cargo-deny and
cargo-audit, each downloaded at a pinned version and hash.

`node scripts/rust-helper.mjs <linux|win32> <x64|arm64> <out dir> --twice` builds the helper as
the release does, twice, and fails unless both builds are the same file. `rust-toolchain.toml`
pins the compiler; `Cargo.lock` and `deny.toml` pin and limit the crates. On Windows or Linux,
`npm run helper:dev` builds this computer's helper and links it, as on a Mac.

The release signs the Windows helper with Authenticode through Azure Trusted Signing, in the
`signing` environment. Its variables: `AZURE_CLIENT_ID`, `AZURE_TENANT_ID`,
`AZURE_SUBSCRIPTION_ID` (an app registration with a federated credential for this repository's
`signing` environment, so no secret is stored), `AZURE_SIGNING_ENDPOINT`, `AZURE_SIGNING_ACCOUNT`
and `AZURE_SIGNING_PROFILE`. The Linux helper is not signed: unidy's pin is its check.

### Checked by hand on Windows

On a Windows PC with Node 24 and Rust (rustup.rs), from the repository:

```powershell
npm ci; npm run helper:dev
node_modules\@unidy\cli-win32-x64\unidy-helper.exe
{"id":1,"op":"hello"}
{"id":2,"op":"item.set","name":"check","value":"cnQtMQ=="}
{"id":3,"op":"key.create","name":"check"}
{"id":4,"op":"key.sign","name":"check","message":"bQ=="}
{"id":5,"op":"clipboard.copy","value":"MTIzNDU2","clearAfterSeconds":15}
{"id":6,"op":"key.delete","name":"check"}
{"id":7,"op":"item.delete","name":"check"}
```

1. `hello` answers `keychain: true`, and `hardwareKeys: true` on a PC with a TPM (`tpm.msc` shows
   one); `elevated: false`. From a terminal opened with "Run as administrator" it answers
   `elevated: true`.
2. After line 2, Credential Manager (Windows Credentials, Generic) lists `com.unidy.cli/item:check`,
   with persistence "Local computer"; after line 7 it is gone.
3. Line 3 answers `hardware: true` with a TPM, and line 4 a signature, with no window asking for
   anything.
4. After line 5, `123456` pastes with Ctrl+V. Win+V (clipboard history, turned on) does not list
   it. With "Sync across your devices" on, it does not reach another device. 15 seconds later the
   clipboard is empty, even after the helper is closed (Ctrl+Z, Enter).
5. Repeat line 5 and copy something else within the 15 seconds: it stays.

### Checked by hand on Linux

On a desktop session (GNOME or KDE), after `npm ci && npm run helper:dev`, run
`node_modules/@unidy/cli-linux-*/unidy-helper` with the same lines.

1. `hello` answers `keychain: true` and `hardwareKeys: false`. With the keyring locked, line 2
   opens the keyring's own password window.
2. After line 2, Seahorse (Passwords and Keys) or KWalletManager lists "Unidy (item:check)"; after
   line 7 it is gone.
3. After line 5, `123456` pastes. A clipboard manager (GNOME's Clipboard Indicator, KDE's
   Klipper) keeps no entry of it. 15 seconds later nothing pastes.
4. On Wayland without data control (GNOME), line 5 answers `unavailable`, or copies through
   XWayland where there is a `DISPLAY`.
