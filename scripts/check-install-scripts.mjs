// Fails when installing the package would run any script: packs it, installs the tarball into an
// empty folder without running anything, and looks at every package installed.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const HOOKS = ['preinstall', 'install', 'postinstall', 'prepare'];
const work = mkdtempSync(join(tmpdir(), 'unidy-install-'));
try {
  const [{ filename }] = JSON.parse(execFileSync('npm', ['pack', '--json', '--pack-destination', work], { encoding: 'utf8' }));
  execFileSync('npm', ['install', '--ignore-scripts', '--no-audit', '--no-fund', '--prefix', work, join(work, filename)], {
    stdio: 'ignore',
  });
  const found = packages(join(work, 'node_modules')).flatMap((dir) => {
    const manifest = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
    const hooks = HOOKS.filter((h) => manifest.scripts?.[h] !== undefined);
    if (existsSync(join(dir, 'binding.gyp'))) hooks.push('binding.gyp');
    return hooks.map((h) => `${manifest.name}: ${h}`);
  });
  if (found.length > 0) {
    console.error(`Installing would run:\n${found.join('\n')}`);
    process.exitCode = 1;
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
