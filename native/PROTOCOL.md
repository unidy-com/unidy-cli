# The helper protocol

`unidy` reaches the computer's keychain, its hardware key, its own check of the person (Touch ID,
Windows Hello, the system password) and the clipboard through a small native helper per platform
(`native/<platform>/`). Node cannot reach them by itself without putting a secret in a command's
arguments.

## Running it

- `unidy` starts the helper with **no argument**, after checking every file of its platform
  package against the SHA-256 pinned in `helpers.json` (`src/helper/locate.ts`). Of unidy's
  environment it passes only where the person's session is (`helperEnvironment`,
  `src/helper/client.ts`): nothing on macOS; on Linux `DBUS_SESSION_BUS_ADDRESS`,
  `XDG_RUNTIME_DIR`, `DISPLAY`, `WAYLAND_DISPLAY` and `XAUTHORITY`; on Windows `SystemRoot`.
- One JSON object per line on the helper's stdin, one answer per line on its stdout, in order.
  stderr is discarded. A line over 1 MiB is refused.
- The helper exits when its stdin closes. It runs no shell, opens no network connection, and holds
  nothing between runs but what the keychain keeps.

The same cases, which every helper must answer alike, are in `vectors/protocol.json`: each
helper's tests run them.

## Requests and answers

Every request has `id` (an integer) and `op`. Every answer has the same `id`, then either
`"ok": true` and the result's fields, or `"ok": false` and `error`:

| error | meaning |
|---|---|
| `not_found` | no such item or key |
| `exists` | `key.create` on a name that has a key: delete it first |
| `denied` | the person declined or failed the computer's check |
| `untrusted` | `approve`: core's signature over the statement does not verify against a pinned key |
| `unavailable` | no keychain, Secure Enclave or check on this computer (or the helper is not signed into unidy's access group); on Windows and Linux, also every approval op and every `presence: true` |
| `bad_request` | a malformed request, unknown op, or invalid field |
| `failed` | anything else |

No answer carries a system message: only these codes.

Bytes travel as standard base64 (`value`, `message`), signatures and key coordinates as base64url.
`name` is 1 to 64 characters of letters, digits, `-`, `_` and `.`. Items and keys are kept apart:
`item.get` never reads a key.

| op | fields | answer |
|---|---|---|
| `restrict` | `prefix` (plain, ending in `.`) | |
| `hello` | | `protocol` (1), `platform`, `keychain`, `hardwareKeys`, `presence`, `approvals` (whether `approve` can work here; otherwise unidy uses Approve in Unidy); on Windows and Linux also `elevated` (an administrator's or root's run) and `serviceAccount` |
| `item.set` | `name`, `value`, `presence` (optional) | |
| `item.get` | `name`, `reason` (optional) | `value` |
| `item.delete` | `name` | |
| `key.create` | `name`, `presence` (optional) | `kty` "EC", `crv` "P-256", `x`, `y`, `hardware` |
| `key.public` | `name` | as `key.create` |
| `key.sign` | `name`, `message`, `reason` (optional) | `signature`: ES256, raw r‖s, 64 bytes |
| `key.delete` | `name` | |
| `approval.create` | `name` | as `key.create` |
| `approval.public` | `name` | as `key.create` |
| `approval.delete` | `name` | |
| `approve` | `name`, `statement`, `nonce` (32 bytes), `signature` (core's, base64url) | `signature`: the approval key's, ES256 |
| `clipboard.copy` | `value` (UTF-8), `clearAfterSeconds` (1 to 600) | |

- `presence: true` on an item or a key asks the person (Touch ID or the password) each time it is
  read or used; `reason` is what the dialog says.
- `key.create` makes the key in the Secure Enclave when the Mac has one (`hardware: true`), else in
  software, kept in the keychain. The private key is never answered: the helper signs. With
  `presence: true`, every signature asks the person: the Secure Enclave key through its own access
  control, a software key through the presence of the keychain item that holds it. The public key
  is kept apart, so `key.public` never asks.
- **Approval keys** (`approval.*`) are apart from other keys: `key.sign` cannot reach them, and
  they sign only through `approve`. Each asks the person every time it is used (the Secure Enclave
  key through its access control, a software key through its item).
- `approve` approves a change in core's words (A3b). `statement` is one line of plain text, at most
  400 characters, written by core in the person's language. Both core and the approval key sign the
  same message:

  ```text
  "unidy-approval-1" ‖ 0x00 ‖ nonce (32 bytes) ‖ SHA-256(statement, UTF-8)
  ```

  The helper checks core's signature against core's statement keys, pinned in its signed bundle
  from `native/statement-keys` (`UnidyStatementKeys` in Info.plist, covered by the bundle's signature
  and by unidy's pins), and
  answers `untrusted` before asking anything if none verifies, or `unavailable` when no key is
  pinned. Then the computer's dialog shows the statement word for word, and the approval key signs
  the message. So the words the person approves are core's, whatever program asked.
- `restrict`, once per run, limits the helper until it exits to items and keys whose names start
  with `prefix`, and closes the clipboard. `unidy mcp` restricts its helper to `mcp.` before
  anything else, so an agent's process can reach no vault, code, password or unidy's own session.
  A name outside the prefix answers `bad_request`, before anything else is checked.
- `clipboard.copy` puts the value on this computer's clipboard only (on macOS,
  `prepareForNewContents(with: .currentHostOnly)`: no Universal Clipboard to the person's iPhone or
  iPad), marks it concealed and transient (`org.nspasteboard.ConcealedType`,
  `org.nspasteboard.TransientType`), so clipboard history skips it, and starts a detached copy of
  the helper (`unidy-helper clear-clipboard <change count> <seconds>`, numbers only) that clears
  it after `clearAfterSeconds` only if nothing was copied since. It outlives `unidy`.

## Windows and Linux

One helper in Rust (`native/rust`) for both. It answers the same cases as the macOS helper
(`vectors/protocol.json`), but for what only the Mac can give:

- **Nothing is approved here.** On macOS only Unidy's signed helper opens an approval key, and
  Touch ID shows core's statement. Windows and Linux give neither to a program installed this way:
  any program of the person's opens a key by its name, and Windows Hello shows its own words. So
  `approval.*` and `approve` answer `unavailable`, `hello` says `approvals: false`, and unidy has
  each change approved in the Unidy app.
- **Nothing asks for the person's presence yet:** `presence: true` answers `unavailable`.
- `hello` tells who runs it: unidy refuses a service account's run, and an administrator's unless
  told (`checkAccount`, `src/helper/index.ts`).
- `key.public` answers from the key itself, and `hardware` for that key, not for the computer:
  no copy of the public key is kept, which another program could rewrite.

### Windows

- **Items** are generic credentials in the Credential Manager, named `com.unidy.cli/<name>`, kept
  for this user on this computer (`CRED_PERSIST_LOCAL_MACHINE`: they never roam with a domain
  profile), protected by Windows for that user. Any program of the person's can read them, as any
  credential there. An item holds up to 2560 bytes.
- **Keys** are made by the TPM (the Platform Crypto Provider): not exportable, usable only on this
  computer. Where there is no TPM 2.0 (the helper asks the TPM itself), or it refuses a P-256
  key, the key is made in Windows' software key store and `hardware` is false: that store
  refuses to export it, but keeps it as a file of the person's profile, so it guards the session
  from copies of files, backups and logs, not from a program running as the person. Any program of
  the person's can sign with either key while it runs on this computer; only the TPM's cannot be
  copied elsewhere.
- **The clipboard** is opened for a window of the helper's own that shows nothing, and takes the
  value with `ExcludeClipboardContentFromMonitorProcessing`,
  `CanIncludeInClipboardHistory` 0 and `CanUploadToCloudClipboard` 0, so it is in no clipboard
  history (Win+V) and on no other device. A detached copy of the helper (`unidy-helper
  clear-clipboard <sequence number> <seconds>`, numbers only) empties the clipboard after
  `clearAfterSeconds` only if nothing was copied since.
- A crash of the helper is not reported to Windows Error Reporting, so no dump of it is written.
  What the helper starts inherits none of its pipes, so unidy never waits for the clearer.
- The helper is `unidy-helper.exe`, with the C runtime inside, signed with Authenticode, in
  `@unidy/cli-win32-x64` and `@unidy/cli-win32-arm64`.

### Linux

- **Items** are in the person's default keyring, through the Secret Service (GNOME Keyring,
  KWallet, KeePassXC), with the attributes `application` `com.unidy.cli` and `name`. Secrets
  travel encrypted on the bus. A locked keyring asks the person for its password; with no Secret
  Service or no default keyring, `keychain` is false and unidy does not sign in. Any program of
  the person's can read them, as any secret there.
- **Keys** are in software (`hardwareKeys: false`), kept as items in the same keyring. They guard
  the session from what copies files, backups and logs, not from a program running as the person,
  which can read the key with the session. unidy signs in on such a key only after the person's
  yes, for `cli.max_days_software` days.
- **The clipboard:** a detached copy of the helper (`unidy-helper serve-clipboard <seconds>`, the
  value on its stdin) owns the selection, marked `x-kde-passwordManagerHint` `secret` so
  clipboard managers keep no history of it, and exits after `clearAfterSeconds` or when something
  else is copied, which leaves nothing behind. On X11, and on Wayland where the compositor offers
  data control; elsewhere `clipboard.copy` answers `unavailable`, and unidy offers `--print`.
- The helper allows no core dump of itself (`PR_SET_DUMPABLE` 0, which also keeps the person's
  other programs from reading its memory) nor of unidy, which started it.
- The helper is `unidy-helper`, one static file that needs no library of the distribution, in
  `@unidy/cli-linux-x64` and `@unidy/cli-linux-arm64`.

## macOS

- **The keychain** is the data-protection keychain: items `kSecAttrAccessibleWhenUnlockedThisDeviceOnly`,
  never synchronised to iCloud, in the access group `<team>.com.unidy.cli`. Only a helper signed by
  Unidy's Developer ID with its provisioning profile can use it; any other build answers
  `keychain: false`.
- **The bundle** is `unidy-helper.app` (`CFBundleDisplayName` "Unidy", the name Touch ID shows),
  with hardened runtime, notarized and stapled, in `@unidy/cli-darwin-arm64` and
  `@unidy/cli-darwin-x64`.
- The helper sets its own core dump limit to zero.
