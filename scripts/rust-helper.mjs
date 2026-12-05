// Builds the Windows or Linux helper (native/rust) for one platform and puts it, alone, in
// <out dir>, ready for scripts/platform-package.mjs.
//
//   node scripts/rust-helper.mjs <os> <cpu> <out dir> [--twice]
//
// Linux helpers are static (musl), so one file runs on every distribution; Windows helpers carry
// the C runtime. Paths are taken out of the file, Windows' linker writes no time nor folder into
// it (/Brepro, and the debug record names only its file), and --twice builds it a second time, elsewhere,
// and fails unless both are the same file byte for byte.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const CRATE = join(ROOT, 'native', 'rust');
const TARGETS = {
  'linux-x64': 'x86_64-unknown-linux-musl',
  'linux-arm64': 'aarch64-unknown-linux-musl',
  'win32-x64': 'x86_64-pc-windows-msvc',
  'win32-arm64': 'aarch64-pc-windows-msvc',
};

export function rustHelper(os, cpu, outDir, twice = false) {
  const target = TARGETS[`${os}-${cpu}`];
  if (target === undefined) throw new Error(`no Rust helper for ${os}-${cpu}`);
  const name = os === 'win32' ? 'unidy-helper.exe' : 'unidy-helper';
  const cargoHome = process.env.CARGO_HOME ?? join(homedir(), '.cargo');
  const flags = [`--remap-path-prefix=${ROOT}=.`, `--remap-path-prefix=${cargoHome}=cargo`];
  if (os === 'win32') flags.push('-Ctarget-feature=+crt-static', '-Clink-arg=/Brepro', '-Clink-arg=/PDBALTPATH:%_PDB%');
  const build = (targetDir) => {
    execFileSync('cargo', ['build', '--release', '--locked', '--target', target, '--target-dir', targetDir], {
      cwd: CRATE,
      stdio: 'inherit',
      env: { ...process.env, CARGO_ENCODED_RUSTFLAGS: flags.join('\x1f') },
    });
    return join(targetDir, target, 'release', name);
  };
  execFileSync('rustup', ['target', 'add', target], { cwd: CRATE, stdio: 'inherit' });
  const built = build(join(CRATE, 'target'));
  const hash = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');
  if (twice && hash(build(join(CRATE, 'target', 'again'))) !== hash(built)) {
    throw new Error(`two builds of the ${os}-${cpu} helper differ`);
  }
  mkdirSync(outDir, { recursive: true });
  copyFileSync(built, join(outDir, name));
  return { file: join(outDir, name), sha256: hash(built) };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [os, cpu, outDir, flag] = process.argv.slice(2);
  const { file, sha256 } = rustHelper(os, cpu, outDir, flag === '--twice');
  console.log(`${sha256}  ${file}`);
}
