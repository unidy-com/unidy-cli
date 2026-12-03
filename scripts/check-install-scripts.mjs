// Fails when installing unidy would run any script. Packs the main package, installs the tarball
// into an empty folder without running anything (its helpers are not published yet, so they are
// omitted there), and looks at every package installed; then looks into each platform package's
// tarball given as an argument, as each user's install gets one of them.
//
//   node scripts/check-install-scripts.mjs [platform package tarball...]
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const HOOKS = ['preinstall', 'install', 'postinstall', 'prepare'];
const platformTarballs = process.argv.slice(2).map((t) => resolve(t));
const work = mkdtempSync(join(tmpdir(), 'unidy-install-'));
try {
  const [{ filename }] = JSON.parse(execFileSync('npm', ['pack', '--json', '--pack-destination', work], { encoding: 'utf8' }));
  const prefix = join(work, 'main');
  mkdirSync(prefix);
  execFileSync(
    'npm',
    ['install', '--ignore-scripts', '--omit=optional', '--no-audit', '--no-fund', '--prefix', prefix, join(work, filename)],
    { stdio: 'ignore' },
  );
  const dirs = packages(join(prefix, 'node_modules'));
  platformTarballs.forEach((tarball, i) => {
    const out = join(work, `platform-${i}`);
    mkdirSync(out);
    execFileSync('tar', ['-xzf', tarball, '-C', out]);
    dirs.push(join(out, 'package'));
  });
  const found = dirs.flatMap((dir) => {
    const manifest = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
    const hooks = HOOKS.filter((h) => manifest.scripts?.[h] !== undefined);
    if (existsSync(join(dir, 'binding.gyp'))) hooks.push('binding.gyp');
    return hooks.map((h) => `${manifest.name}: ${h}`);
  });
  if (found.length > 0) {
    console.error(`Installing would run:\n${found.join('\n')}`);
    process.exitCode = 1;
  } else {
    console.log(`No install script in ${dirs.length} packages.`);
  }
} finally {
  rmSync(work, { recursive: true, force: true });
}

function packages(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isDirectory() && !e.name.startsWith('.'))
    .flatMap((e) => {
      const path = join(dir, e.name);
      if (e.name.startsWith('@')) return packages(path);
      return [path, ...packages(join(path, 'node_modules'))];
    });
}
