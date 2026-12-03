# The helper protocol

`unidy` reaches the computer's keychain, its hardware key, its own check of the person (Touch ID,
Windows Hello, the system password) and the clipboard through a small native helper per platform
(`native/<platform>/`). Node cannot reach them by itself without putting a secret in a command's
arguments.

## Running it

- `unidy` starts the helper with **no argument and an empty environment**, after checking every
  file of its platform package against the SHA-256 pinned in `helpers.json`
  (`src/helper/locate.ts`).
- One JSON object per line on the helper's stdin, one answer per line on its stdout, in order.
  stderr is discarded. A line over 1 MiB is refused.
- The helper exits when its stdin closes. It runs no shell, opens no network connection, and holds
  nothing between runs but what the keychain keeps.

## Requests and answers

Every request has `id` (an integer) and `op`. Every answer has the same `id`, then either
`"ok": true` and the result's fields, or `"ok": false` and `error`:

| error | meaning |
|---|---|
| `not_found` | no such item or key |
| `exists` | `key.create` on a name that has a key: delete it first |
| `denied` | the person declined or failed the computer's check |
| `untrusted` | `approve`: core's signature over the statement does not verify against a pinned key |
| `unavailable` | no keychain, Secure Enclave or check on this computer (or the helper is not signed into unidy's access group) |
| `bad_request` | a malformed request, unknown op, or invalid field |
| `failed` | anything else |

No answer carries a system message: only these codes.

Bytes travel as standard base64 (`value`, `message`), signatures and key coordinates as base64url.
`name` is 1 to 64 characters of letters, digits, `-`, `_` and `.`. Items and keys are kept apart:
`item.get` never reads a key.

| op | fields | answer |
|---|---|---|
| `restrict` | `prefix` (plain, ending in `.`) | |
| `hello` | | `protocol` (1), `platform`, `keychain`, `hardwareKeys`, `presence` |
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
  (`UnidyStatementKeys` in Info.plist, covered by the bundle's signature and by unidy's pins), and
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

## macOS

- **The keychain** is the data-protection keychain: items `kSecAttrAccessibleWhenUnlockedThisDeviceOnly`,
  never synchronised to iCloud, in the access group `<team>.com.unidy.cli`. Only a helper signed by
  Unidy's Developer ID with its provisioning profile can use it; any other build answers
  `keychain: false`.
- **The bundle** is `unidy-helper.app` (`CFBundleDisplayName` "Unidy", the name Touch ID shows),
  with hardened runtime, notarized and stapled, in `@unidy/cli-darwin-arm64` and
  `@unidy/cli-darwin-x64`.
- The helper sets its own core dump limit to zero.
