// For development on a Mac: builds the helper (ad hoc, or signed with UNIDY_SIGN_IDENTITY,
// UNIDY_TEAM_ID and UNIDY_PROFILE as native/darwin/bundle.sh says), packs it as the release
// does, writes helpers.json, and links the package into node_modules so unidy finds it.
// Undo with: npm run helper:dev:clean
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { platformPackage } from './platform-package.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const work = join(ROOT, 'native', '.dev');
const name = `@unidy/cli-${process.platform}-${process.arch}`;
const link = join(ROOT, 'node_modules', ...name.split('/'));
rmSync(work, { recursive: true, force: true });
rmSync(link, { force: true });
rmSync(join(ROOT, 'helpers.json'), { force: true });
if (process.argv[2] === 'clean') process.exit(0);
if (process.platform !== 'darwin') throw new Error('helper:dev builds the macOS helper; run it on a Mac');

const helper = join(work, 'helper');
mkdirSync(helper, { recursive: true });
const arch = process.arch === 'arm64' ? 'arm64' : 'x86_64';
execFileSync(join(ROOT, 'native', 'darwin', 'bundle.sh'), [arch, '0.0.0', helper], { stdio: 'inherit' });
const { pin, dir } = platformPackage(process.platform, process.arch, helper, join(work, 'out'));
writeFileSync(join(ROOT, 'helpers.json'), `${JSON.stringify(pin, null, 2)}\n`);
mkdirSync(join(ROOT, 'node_modules', '@unidy'), { recursive: true });
symlinkSync(dir, link);
console.log(`${name} linked from ${dir}`);
