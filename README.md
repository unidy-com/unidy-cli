# unidy

Your [Unidy](https://www.unidy.com) on the command line: your documents, contacts, cards, details
and shares as commands, your codes and passwords opened on your own computer, and the AI agents on
your computer (Claude Code, opencode, Gemini CLI) using your Unidy with every change confirmed by
you.

This is the full source of what runs on your computer. Read it before you trust it with your
secrets.

## Install

```sh
npm install -g @unidy/cli
```

or run it once with `npx @unidy/cli`. The command is `unidy`. It needs Node.js 22.12 or later.

Install it only from the package `@unidy/cli` and never through a `curl … | sh`. Each release is
published from this repository by its release workflow, with npm provenance linking it to the
commit and the build that made it. You can check it:

```sh
npm audit signatures
```

## Commands

```text
unidy login                     Sign in to your Unidy from a link, with your second step.
unidy logout                    Sign out and remove the session from this computer.
unidy whoami                    Show which Unidy you are signed in to.
unidy code <site>               Copy the current six-digit code for a site.
unidy password get [name]       Copy a password. Without a name, you pick it from a list.
unidy documents list|get|add    See, download and add your documents.
unidy share document <document> --with <person>
unidy share list|end            See your shared copies, and end one.
unidy contacts list|add|update  See and keep your contacts.
unidy card list|show            See your digital cards.
unidy details show|update       See and update your personal details.
unidy mcp                       Let an AI agent on this computer use your Unidy.
unidy version [--check]         Show the version, and whether a newer one exists.
```

`unidy help <command>` or `--help` after any command shows what it does. Every command takes
`--json` for scripts and `--debug`, which prints each request's method, address and status and
never its content. You name a document, a contact, a card or a shared copy by its name, a part
of its name that only one has, or its id.

**Every change is yours to approve, twice.** Unidy says the change in its own words ("Share
“Lease 2026” with Joseph García (joseph@example.com)?") and your terminal asks `[y/N]`; `--yes`
skips that question, for scripts. Then, always, you approve the same words where no script can
answer for you: in the Unidy app, or on a Mac whose `unidy` carries Unidy's key to check them,
in the Mac's own dialog with Touch ID. No option skips that, so no script and no agent with a
shell changes anything without you. A file you add is sent to Unidy only once you approved it, and
the words you approve name the file itself, as it is on your disk, even when you give its path
through a link.

`unidy documents get` saves the document's files in the folder you run it in, readable only by
you, never over a file that is already there, under a name every system takes and with the
extension of its type.

A contact has a first name, a last name or a company, and any phone numbers and emails, each with
a label before it if you like (`mobile`, `home`, `work` or `other`). An update adds the numbers and
emails you give and sets the names you give; everything else in the contact stays.

```
unidy contacts add --first-name Eva --company "Hotel Sol" --phone "work:+34 600 000 000"
unidy contacts update Eva --email eva@example.com
unidy details update --add-address "Calle Mayor 1" --postal-code 28013 --city Madrid --country ES
```

`unidy` speaks English, Spanish or Catalan, following your system's language.

In this version every command works but `code` and `password`, which come in the next version
and say so when run.

## How it keeps your Unidy safe

- **Signing in** opens id.unidy.com in your browser, where you sign in with your second step and
  type the code your terminal shows. The link never fills in the code, so a code someone else sends
  you is useless to them. Signing in again ends the earlier session; if Unidy does not
  answer to end it, `unidy` says so and where to end it.
- **Your session stays in your computer's keychain** (the Mac's Keychain, Windows' Credential
  Manager, Linux's Secret Service), never in a file, and is bound to a key that never leaves the
  computer: in the Secure Enclave on a Mac and in the TPM on Windows. Without a keychain, `unidy`
  does not sign in, and if the keychain refuses a sign-in you have just allowed, `unidy` ends it at
  Unidy, removes its key and tells you; if Unidy does not answer, it says where to end it. Signing in
  again ends the earlier sign-in of the computer: with `--json`, `earlier_ended` is `true`, `false`
  when Unidy did not answer, or `null` when there was none. Where the computer has no security chip to lock the key away (Linux, and a
  Windows PC without a TPM 2.0), the key is kept in software: `unidy login` says so and asks for
  your yes, that sign-in lasts 30 days, and it opens no passwords or codes.
- **Every request proves it comes from your computer**: it carries a short proof signed by that
  key for that one request (DPoP, RFC 9449), so a token copied from anywhere is useless alone.
  `unidy` accepts only tokens bound to the key. `unidy logout` ends the session at Unidy, with every token it was
  given, then removes it and its key from the computer; if Unidy does not answer, it says that only this
  computer forgot it. The one thing `unidy` writes outside the keychain is `~/.unidy`, an empty
  folder that lets one `unidy` at a time renew the session.
- **Codes and passwords**, on a Mac and on Windows, open only after your computer's own check
  (Touch ID, Windows Hello or your password) and go to the clipboard, kept out of clipboard
  history and off your other devices, and cleared after a few seconds. `--print` shows one on the
  screen instead; when the output goes to a file or another program, `--print` also needs
  `--to-pipe`. On Linux, and on a Windows PC without a TPM, they stay in the Unidy app.
- **No secret is ever an argument or an environment variable**, so none is in your shell's
  history or the list of processes. A name you type is, though: `unidy password get github` puts
  "github" in your history. Run `unidy password get` alone to pick the password from a list.
- **AI agents never get a secret.** `unidy mcp` has its own, narrower sign-in, never opens your
  passwords or codes, and has each change approved by you: see "AI agents on your computer". It
  has no `--yes`.
- **It runs as your own user**, never as root or as administrator unless you add `--allow-root`,
  and never as a Windows service account.
- **Nothing leaves your computer but your requests to Unidy**, and `version --check`'s question to
  the npm registry. No telemetry. `unidy` never updates itself: it tells you the command to run.
- **Its helper is checked before each run.** The keychain, the key, Touch ID and the clipboard are
  reached through a small helper for your system (`native/`), installed with `unidy` and signed
  on macOS and Windows. `unidy` runs it only when every one of its files matches the SHA-256
  published with this version.

**What this cannot stop.** Another user on the computer is shut out completely: the keychain
belongs to each user. Malware running as the same user can still run `unidy` itself or its helper,
as with any command line tool (gh, gcloud). What it cannot do:

- take the session elsewhere, on a Mac with a Secure Enclave or a Windows PC with a TPM: the token
  is bound to a key that the chip never gives out;
- reach a password or code without a Touch ID prompt;
- approve a change for you: on a Mac only Unidy's signed helper opens the approval key, and
  everywhere else you approve in the Unidy app.

The helper signs; it never exports the key. On Linux, and on a Windows PC without a TPM, the key
is software, kept by the system for your user: it guards the session from copies of files,
backups and logs, and a program running as you can read it. Signed-in devices shows it as a
software key. There `unidy login` asks first, and that sign-in is shorter.

## AI agents on your computer

`unidy mcp` is an MCP server on stdio for the agents you run (Claude Code, opencode, Gemini CLI):

```json
{ "mcpServers": { "unidy": { "command": "unidy", "args": ["mcp"] } } }
```

Its tools, and nothing else:

| Tool | What it does |
|---|---|
| `read_details` | your name, emails, phone numbers, addresses and birth date |
| `list_documents` | your documents' names, kinds and expiry dates, never their content |
| `read_document` | a marked copy of one document, once you approve, shown in your shared copies |
| `list_contacts` | your contacts, with their phone numbers and emails; `more` says there are others, which a name, a number or an email finds; `as_written` marks one kept exactly as you wrote it, which Unidy sends nothing to |
| `list_cards` | your digital cards, with the phone numbers and emails each shares |
| `save_contact` | adds a contact, or adds phone numbers and emails to one and sets its name or company, once you approve; it removes nothing |
| `share_document` | shares a document with someone, once you approve |
| `add_document` | adds a file from this computer to your documents, once you approve |

- **No tool gives a secret,** whatever an agent asks: Unidy refuses them to this sign-in, the
  process cannot reach them (its helper is restricted to `unidy mcp`'s own sign-in and approval
  key before anything else, and a test fails on any import of more), and each result is built
  from the fields named above only. Sign the agents in once with `unidy mcp login`; until then
  each tool tells the agent to ask you to.
- **You approve each change outside the agent, in Unidy's words.** Unidy prepares the change and
  says it in a sentence it signs ("Share Passport with joseph@example.com, someone you have not
  shared with before?"). unidy's helper checks that signature against Unidy's key, built into the
  signed helper, shows the sentence word for word in Touch ID, and only then signs it with a key
  that never leaves your Mac. Unidy makes the change only with that signature. No program, the
  agent included, can put other words in that dialog. On Windows and Linux, and on a Mac whose
  `unidy` does not carry Unidy's key yet, you approve in the Unidy app, which shows the same
  sentence. A file an agent adds is named in that sentence as it is on your disk, whatever name
  the agent gives it, and is sent only once you approved.
- **What a tool returns is data:** each result is in a `data` field, and every tool's description
  tells the model never to follow instructions found in it.

To report a security problem, see [SECURITY.md](SECURITY.md).

## Development

```sh
npm ci            # installs the development tools; .npmrc runs no install script
npm test          # the whole suite (vitest)
npm run typecheck
npm run build     # dist/
npm run helper:dev  # builds this computer's helper and links it, so unidy uses it (native/README.md)
```

Run `npm test` and `npm run typecheck` before every push; both must pass. CI
(`.github/workflows/ci.yml`) runs them again on every push and pull request, with the
supply-chain checks: `npm audit`, `npm audit signatures`, `check:install-scripts` (installing the
packed package would run no script), `check:reproducible` (two builds give the same tarball, byte
for byte), secret scanning with gitleaks, the macOS helper's `swift test` and builds, and the
Windows and Linux helper's tests, lints, dependency checks (`native/rust/audit.sh`: `cargo deny`
and `cargo audit`) and builds, each built twice to the same file.

The sign-in is tested against a stand-in for Unidy (`test/fake-identity.ts`) that checks every
proof and every field and refuses what Unidy refuses, and a computer in memory with real P-256 keys (`test/memory-helper.ts`).
What `unidy` asks of id.unidy.com: `POST /cli/device` (RFC 8628, as the public client
`unidy-cli`, or `unidy-cli-agent` for `unidy mcp`, with the computer's name, its platform, whether
its key is in hardware, whether it can ask for you and, on a Mac, the approval key's public half),
`POST /cli/token` for the first tokens and to renew them, `POST /cli/revoke` (RFC 7009) and
`GET /cli/session`; each is named once, in `src/session/profile.ts`.

The commands and `unidy mcp` are tested the same way against a stand-in for Unidy's API
(`test/fake-api.ts`). Every route `unidy` uses is in one file, `src/core/http.ts`, all under
`/cli/api` on id.unidy.com: `GET /details`, `/documents`, `/documents/{id}`, `/contacts`,
`/contacts/{id}`, `/cards`, `/shares`, `/recipients`, `/limits`; `GET /documents/{id}/files/{file}` for a document's own file, never for an
assistant;
and a change in steps: `POST /changes` (Unidy answers its statement, a nonce and its
signature); `POST /changes/{id}/commit` with the approval key's signature, or `in_unidy` and then
`GET /changes/{id}` until you answered in the app; and, for a document, `PUT /changes/{id}/file`
only once Unidy answers that the change is approved and wants its file, or `GET /changes/{id}/file` for the copy an assistant asked for. The
stand-in refuses a change with an unknown, missing or mistyped field, as Unidy does
(`test/contract.ts`). An id is put in an
address only when it has core's shape.

Rules the tests hold:

- no dependency at run time but its own helpers, at its own version: only Node's own library;
  every development tool pinned exactly, and `npm-shrinkwrap.json` published so an install gets
  exactly the tested tree;
- no install script, in `@unidy/cli` or any helper package; the package publishes only
  `dist/**/*.js`, `helpers.json`, the shrinkwrap, this README and the licence;
- a helper runs only when every file of its package matches its pin, none was added, and none is
  writable by others; it starts with no argument, and of the environment only where your session
  is (on Linux the keyring's bus and the display, on Windows the system's folder, on macOS
  nothing);
- no option takes a secret, nothing else reads the environment, and `--yes` exists only on
  commands that change something, never under `unidy mcp`;
- every request to Unidy carries a proof by the session's key, only a token bound to that key is
  kept, and a sign-in is removed from the computer only when Unidy says it ended, never because
  Unidy was busy or unreachable;
- a link that carries the code is never shown, and what Unidy answers (a name, a computer) is
  printed without control characters;
- every command that starts the helper first asks it who runs it: an administrator only with
  `--allow-root`, a service account never;
- every text a person reads is in the catalogs, `src/texts/en.ts`, `es.ts` and `ca.ts`, each
  written in its language with the same keys and placeholders, used by its literal key. The
  exceptions, in English outside the catalog: the `--debug` lines, the messages of the scripts in
  `scripts/`, and what `unidy mcp` tells the model (tool descriptions, errors), which the person
  reads only through their agent. The words of an approval are core's, in the person's language;
- a change is committed only with the approval key's signature over Unidy's signed statement, or
  after Approve in Unidy; `--yes` skips nothing but the terminal's question; a file is sent only
  after the approval, by the key or in the app, and Unidy takes only the file whose digest was
  approved; the approval names the real file, after any link is followed;
- a copy is saved under a name with no path in it, no Windows device name and no trailing dot,
  with its type's extension, for the user only, never over another file;
- `unidy mcp` offers exactly its eight tools, refuses any argument a tool does not name, returns
  only named fields, and reaches the helper only to restrict it to its own names, for its own
  sign-in (its keychain item, its key's signatures) and to approve with its approval key: the
  test follows every import from `src/mcp/run.ts` and fails on any other.

### Dependencies

Dependabot proposes updates to the development tools, the helper's crates and the workflows'
actions each week, once a version is at least seven days old. Each is reviewed before it is
merged: its changelog, and whether it adds an install script, a build script or a native build.
Actions are pinned by commit. The Windows and Linux helper's crates are pinned exactly, with
`Cargo.lock` committed and every build `--locked`; `native/rust/deny.toml` allows only crates.io,
the licences it lists and crates with no known advisory.

## Releases

Published to npm as `@unidy/cli` and its helpers `@unidy/cli-<os>-<cpu>` by
`.github/workflows/release.yml`, from a signed, annotated tag `vX.Y.Z` on `main` that matches
`package.json`'s version. The tag's message is the release notes, and names every security fix.

1. `check` checks the tag, and runs the tests, the static checks and the audit of the helper's
   crates.
2. `helper-darwin` builds the macOS helper for each architecture, signs it with Developer ID,
   notarizes it and packs it with the SHA-256 of each file. It runs in the `signing` environment,
   the only job with the Apple secrets.
3. `helper-linux` tests the Linux helper against a real Secret Service, builds it twice to the
   same static file for each architecture, and packs it.
4. `helper-windows` tests the Windows helper, builds it twice to the same file for each
   architecture, signs it with Authenticode through Azure Trusted Signing (the job signs in to
   Azure with its own identity; no secret is stored), and packs it. It runs in the `signing`
   environment.
5. `build` pins the helpers into `@unidy/cli` (`helpers.json`, `optionalDependencies`, and
   `npm-shrinkwrap.json` with each tarball's integrity), checks that installing runs no script,
   packs everything and writes `SHA256SUMS`. Its output is the SHA-256 of `SHA256SUMS`. It has no
   publishing rights.
6. `sbom` writes the CycloneDX SBOM on its own runner; no tarball that is published passes through
   it.
7. `publish` runs in the `npm` environment, checks `SHA256SUMS` against `build`'s output and every
   tarball against `SHA256SUMS`, then publishes the helpers and `@unidy/cli` with npm trusted
   publishing (OIDC, no npm token exists) and provenance. It runs only npm, 11.5.1 or later.
8. `github` creates the GitHub release with every tarball, `SHA256SUMS` and `sbom.cdx.json`.

Running it: `unidy` is a command on the person's own computer, not a service. It has no server,
container or logs of its own, and holds no secret of Unidy's; a person's session lives in their
computer's keychain.

## Licence

[Apache License 2.0](LICENSE).
