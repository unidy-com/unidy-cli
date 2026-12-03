import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, relative, sep } from 'node:path';

// What this version of unidy trusts: for each platform package, the SHA-256 of every file in it and
// which one runs. Written by the release into helpers.json, beside package.json.
export interface Pin {
  executable: string;
  files: Readonly<Record<string, string>>;
}
export type Pins = Readonly<Record<string, Pin>>;

export type Located =
  | { kind: 'ok'; executable: string }
  | { kind: 'missing' }
  | { kind: 'mismatch'; file: string };

// The files a platform package carries besides the helper, which npm adds itself.
const PACKAGE_FILES = new Set(['package.json', 'README.md', 'LICENSE']);

export function packageName(platform: string, arch: string): string {
  return `@unidy/cli-${platform}-${arch}`;
}

// Finds the helper for this computer and checks it, file by file, against the pins: a file
// changed, added, missing, or writable by others, and the helper is not run.
export function locateHelper(pins: Pins, name: string, packageDir: string | undefined): Located {
  const pin = pins[name];
  if (pin === undefined || packageDir === undefined) return { kind: 'missing' };
  const present = filesUnder(packageDir).filter((f) => !PACKAGE_FILES.has(f));
  for (const file of present) if (pin.files[file] === undefined) return { kind: 'mismatch', file };
  for (const [file, expected] of Object.entries(pin.files)) {
    const path = join(packageDir, ...file.split('/'));
    let stat;
    try {
      stat = statSync(path);
    } catch {
      return { kind: 'mismatch', file };
    }
    if (process.platform !== 'win32' && (stat.mode & 0o022) !== 0) return { kind: 'mismatch', file };
    if (createHash('sha256').update(readFileSync(path)).digest('hex') !== expected) return { kind: 'mismatch', file };
  }
  if (pin.files[pin.executable] === undefined) return { kind: 'mismatch', file: pin.executable };
  return { kind: 'ok', executable: join(packageDir, ...pin.executable.split('/')) };
}

// The installed platform package's folder, as Node resolves it from unidy itself.
export function packageDir(name: string): string | undefined {
  try {
    return dirname(createRequire(import.meta.url).resolve(`${name}/package.json`));
  } catch {
    return undefined;
  }
}

export function readPins(): Pins {
  try {
    return JSON.parse(readFileSync(new URL('../../helpers.json', import.meta.url), 'utf8')) as Pins;
  } catch {
    return {};
  }
}

function filesUnder(dir: string): string[] {
  return (readdirSync(dir, { recursive: true, withFileTypes: true }) as import('node:fs').Dirent[])
    .filter((e) => !e.isDirectory())
    .map((e) => relative(dir, join(e.parentPath, e.name)).split(sep).join('/'));
}
