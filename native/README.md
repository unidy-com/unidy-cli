# The native helpers

One small helper per platform gives `unidy` the keychain, a key that never leaves the computer,
the computer's own check of the person and the clipboard. What they answer: [PROTOCOL.md](PROTOCOL.md).

| Platform | Source | Packages |
|---|---|---|
| macOS | `darwin/` (Swift, Apple's frameworks only) | `@unidy/cli-darwin-arm64`, `@unidy/cli-darwin-x64` |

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

The automatic tests never touch the person's clipboard or ask for Touch ID. On a Mac, with the
helper built, run it and paste these lines:

```sh
native/.dev/out/cli-darwin-*/unidy-helper.app/Contents/MacOS/unidy-helper
{"id":1,"op":"presence","reason":"check the helper"}
{"id":2,"op":"clipboard.copy","value":"MTIzNDU2","clearAfterSeconds":10}
```

1. The dialog names "Unidy" and says "check the helper"; Cancel answers `denied`.
2. `123456` pastes; a clipboard manager that honours nspasteboard.org (Maccy, Raycast, Alfred)
   does not keep it; 10 seconds later the clipboard is empty, even after the helper has exited.
3. Copy something else within the 10 seconds: it stays.
4. On an iPhone or iPad signed in to the same Apple Account, with Handoff on, paste within the 10
   seconds: nothing of `123456` arrives.
5. Spotlight's clipboard history (macOS 26 and later) does not list `123456`.
