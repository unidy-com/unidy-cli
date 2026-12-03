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
unidy share list|end            See and end your shares.
unidy contacts list|add|update  See and keep your contacts.
unidy card list|show            See your digital cards.
unidy details show|update       See and update your personal details.
unidy mcp                       Let an AI agent on this computer use your Unidy.
unidy version [--check]         Show the version, and whether a newer one exists.
```

`unidy help <command>` or `--help` after any command shows what it does. Every command takes
`--json` for scripts and `--debug`, which prints each request's method, address and status and
never its content. A change asks you first ("Share Lease 2026 with Joseph? [y/N]") unless you add
`--yes` in your own terminal.

In this version, `help` and `version` work; the other commands come in the next versions and say
so when run.

## How it keeps your Unidy safe

- **Signing in** opens id.unidy.com in your browser, where you sign in with your second step and
  type the code your terminal shows. The link never fills in the code, so a code someone else sends
  you is useless to them.
- **Your session stays in your computer's keychain** (the Mac's Keychain, Windows' Credential
  Manager, Linux's Secret Service), never in a file, and is bound to a key that never leaves the
  computer. Without a keychain, `unidy` does not sign in.
- **Codes and passwords** open only after your computer's own check (Touch ID, Windows Hello or
  your password) and go to the clipboard, marked so clipboard history skips them, and cleared after
  a few seconds. `--print` shows one on the screen instead; when the output goes to a file or
  another program, `--print` also needs `--to-pipe`.
- **No secret is ever an argument or an environment variable**, so none is in your shell's
  history or the list of processes. A name you type is, though: `unidy password get github` puts
  "github" in your history. Run `unidy password get` alone to pick the password from a list.
- **AI agents never get a secret.** `unidy mcp` has its own, narrower sign-in, never opens your
  passwords or codes, and asks you to confirm each change on your computer's own dialog, which the
  agent cannot answer. It has no `--yes`.
- **It runs as your own user**, never as root, unless you add `--allow-root`.
- **Nothing leaves your computer but your requests to Unidy**, and `version --check`'s question to
  the npm registry. No telemetry. `unidy` never updates itself: it tells you the command to run.

To report a security problem, see [SECURITY.md](SECURITY.md).

## Development

```sh
npm ci            # installs the development tools; .npmrc runs no install script
npm test          # the whole suite (vitest)
npm run typecheck
npm run build     # dist/
```

Run `npm test` and `npm run typecheck` before every push; both must pass. CI
(`.github/workflows/ci.yml`) runs them again on every push and pull request, with the
supply-chain checks: `npm audit`, `npm audit signatures`, `check:install-scripts` (installing the packed package would
run no script), `check:reproducible` (two builds give the same tarball, byte for byte) and secret
scanning with gitleaks.

Rules the tests hold:

- no dependency at run time: only Node's own library; every development tool pinned exactly, and
  `npm-shrinkwrap.json` published so an install gets exactly the tested tree;
- no install script; the package publishes only `dist/**/*.js`, the shrinkwrap, this README and
  the licence;
- no option takes a secret, nothing reads the environment, and `--yes` exists only on commands
  that change something, never under `unidy mcp`;
- every text a person reads is in the catalog, `src/texts/en.ts`, used by its literal key. The
  exceptions, in English outside the catalog: the `--debug` lines and the messages of the scripts
  in `scripts/`.

### Dependencies

Dependabot proposes updates to the development tools and the workflows' actions each week, once a
version is at least seven days old. Each is reviewed before it is merged: its changelog, and
whether it adds an install script or a native build. Actions are pinned by commit.

## Releases

Published to npm as `@unidy/cli` by `.github/workflows/release.yml`, from a signed, annotated tag
`vX.Y.Z` on `main` that matches `package.json`'s version. The tag's message is the release notes,
and names every security fix.

1. `build` checks the tag, runs the checks, packs the tarball and writes its SHA-256. It has no
   publishing rights.
2. `sbom` writes the CycloneDX SBOM on its own runner; the tarball never passes through it.
3. `publish` runs in the `npm` environment and publishes the tarball from `build` with npm trusted
   publishing (OIDC, no npm token exists) and provenance. It runs only npm, 11.5.1 or later.
4. `github` creates the GitHub release with the tarball, `SHA256SUMS` and `sbom.cdx.json`.

Running it: `unidy` is a command on the person's own computer, not a service. It has no server,
container or logs of its own, and holds no secret of Unidy's; a person's session lives in their
computer's keychain.

## Licence

[Apache License 2.0](LICENSE).
