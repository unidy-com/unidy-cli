// Makes the npm package of one platform's helper, @unidy/cli-<os>-<cpu>, and its pin: the SHA-256
// of every file, which unidy checks before it runs the helper.
//
//   node scripts/platform-package.mjs <os> <cpu> <helper dir> <out dir>
//
// <helper dir> holds what the package carries (for macOS, unidy-helper.app). Writes into <out dir>
// the package folder, its tarball and <name>.pin.json.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, cpSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const EXECUTABLES = {
  darwin: 'unidy-helper.app/Contents/MacOS/unidy-helper',
  linux: 'unidy-helper',
  win32: 'unidy-helper.exe',
};
const NAMES = {
  darwin: { arm64: 'macOS on Apple silicon', x64: 'macOS on Intel' },
  linux: { arm64: 'Linux on Arm', x64: 'Linux on x64' },
  win32: { arm64: 'Windows on Arm', x64: 'Windows on x64' },
};

export function platformPackage(os, cpu, helperDir, outDir) {
  const main = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
  const name = `@unidy/cli-${os}-${cpu}`;
  const executable = EXECUTABLES[os];
  const where = NAMES[os]?.[cpu];
  if (executable === undefined || where === undefined) throw new Error(`no helper for ${os}-${cpu}`);
  const dir = join(outDir, `cli-${os}-${cpu}`);
  mkdirSync(dir, { recursive: true });
  cpSync(helperDir, dir, { recursive: true });
  const carried = readdirSync(helperDir);
  writeFileSync(
    join(dir, 'package.json'),
    `${JSON.stringify(
      {
        name,
        version: main.version,
        description: `The helper of @unidy/cli for ${where}: the keychain, the key, the computer's own check and the clipboard.`,
        license: main.license,
        repository: main.repository,
        os: [os],
        cpu: [cpu],
        files: carried,
        preferUnplugged: true,
      },
      null,
      2,
    )}\n`,
  );
  writeFileSync(
    join(dir, 'README.md'),
    `# ${name}\n\nThe helper of [@unidy/cli](https://www.npmjs.com/package/@unidy/cli) for ${where}, installed with it.\nunidy checks the SHA-256 of each of its files before running it. Source:\nhttps://github.com/unidy-com/unidy-cli/tree/main/native\n`,
  );
  copyFileSync(join(ROOT, 'LICENSE'), join(dir, 'LICENSE'));
  const files = {};
  for (const file of filesUnder(join(dir))) {
    if (['package.json', 'README.md', 'LICENSE'].includes(file)) continue;
    files[file] = createHash('sha256').update(readFileSync(join(dir, ...file.split('/')))).digest('hex');
  }
  if (files[executable] === undefined) throw new Error(`${executable} is not in ${helperDir}`);
  const pin = { [name]: { executable, files } };
  const [{ filename }] = JSON.parse(execFileSync('npm', ['pack', '--json', '--pack-destination', outDir], { cwd: dir, encoding: 'utf8' }));
  writeFileSync(join(outDir, `cli-${os}-${cpu}.pin.json`), `${JSON.stringify({ pin, os, cpu, tarball: filename }, null, 2)}\n`);
  return { name, dir, pin, tarball: join(outDir, filename) };
}

function filesUnder(dir) {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((e) => !e.isDirectory())
    .map((e) => relative(dir, join(e.parentPath, e.name)).split(sep).join('/'))
    .sort();
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [os, cpu, helperDir, outDir] = process.argv.slice(2);
  const { name, tarball } = platformPackage(os, cpu, helperDir, outDir);
  console.log(`${name}: ${tarball}`);
}
