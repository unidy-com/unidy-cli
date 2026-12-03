// Pins the platform packages into the main package before it is packed: helpers.json (every
// file's SHA-256), the optionalDependencies at this exact version, and their entries in
// npm-shrinkwrap.json with the integrity of the very tarballs that will be published.
//
//   node scripts/pin-helpers.mjs <dir with cli-*.pin.json and their tarballs>
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const dir = process.argv[2];
const read = (f) => JSON.parse(readFileSync(f, 'utf8'));
const write = (f, v) => writeFileSync(f, `${JSON.stringify(v, null, 2)}\n`);

const pkg = read(join(ROOT, 'package.json'));
const shrinkwrap = read(join(ROOT, 'npm-shrinkwrap.json'));
const fragments = readdirSync(dir)
  .filter((f) => /^cli-.+\.pin\.json$/.test(f))
  .sort()
  .map((f) => read(join(dir, f)));
if (fragments.length === 0) throw new Error(`no pins in ${dir}`);

const pins = {};
const optional = {};
for (const { pin, os, cpu, tarball } of fragments) {
  const [name] = Object.keys(pin);
  pins[name] = pin[name];
  optional[name] = pkg.version;
  const integrity = `sha512-${createHash('sha512').update(readFileSync(join(dir, tarball))).digest('base64')}`;
  const file = name.split('/')[1];
  shrinkwrap.packages[`node_modules/${name}`] = {
    version: pkg.version,
    resolved: `https://registry.npmjs.org/${name}/-/${file}-${pkg.version}.tgz`,
    integrity,
    license: pkg.license,
    optional: true,
    os: [os],
    cpu: [cpu],
  };
}
pkg.optionalDependencies = optional;
shrinkwrap.packages[''].optionalDependencies = optional;
write(join(ROOT, 'helpers.json'), pins);
write(join(ROOT, 'package.json'), pkg);
write(join(ROOT, 'npm-shrinkwrap.json'), shrinkwrap);
console.log(`pinned ${Object.keys(pins).join(', ')}`);
