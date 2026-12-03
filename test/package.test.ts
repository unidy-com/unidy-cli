import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ROOT } from './source.ts';

const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as Record<string, unknown>;
const shrinkwrap = JSON.parse(readFileSync(join(ROOT, 'npm-shrinkwrap.json'), 'utf8')) as {
  packages: Record<string, { dev?: boolean; hasInstallScript?: boolean; version?: string }>;
};

const LIFECYCLE = ['preinstall', 'install', 'postinstall', 'prepare', 'preprepare', 'postprepare', 'prepublish', 'dependencies'];

describe('the published package', () => {
  it('is @unidy/cli, the command unidy, under Apache-2.0', () => {
    expect(pkg.name).toBe('@unidy/cli');
    expect(pkg.bin).toEqual({ unidy: 'dist/cli.js' });
    expect(pkg.license).toBe('Apache-2.0');
  });

  it('runs no script when installed', () => {
    const scripts = Object.keys((pkg.scripts as Record<string, string>) ?? {});
    for (const name of LIFECYCLE) expect(scripts).not.toContain(name);
  });

  it('publishes only the built code, the helpers\' pins and the exact tree to install, besides its README and licence', () => {
    expect(pkg.files).toEqual(['dist/**/*.js', 'helpers.json', 'npm-shrinkwrap.json']);
  });

  it('depends at run time only on its own helpers, at its own version', () => {
    expect(pkg).not.toHaveProperty('dependencies');
    expect(pkg).not.toHaveProperty('peerDependencies');
    const optional = (pkg.optionalDependencies ?? {}) as Record<string, string>;
    for (const [name, version] of Object.entries(optional)) {
      expect(name).toMatch(/^@unidy\/cli-(darwin|linux|win32)-(arm64|x64)$/);
      expect(version).toBe(pkg.version);
    }
    const installed = Object.entries(shrinkwrap.packages).filter(([path, p]) => path !== '' && p.dev !== true);
    expect(installed.map(([path]) => path).sort()).toEqual(Object.keys(optional).map((n) => `node_modules/${n}`).sort());
  });

  it('pins every development tool exactly', () => {
    for (const [name, version] of Object.entries(pkg.devDependencies as Record<string, string>)) {
      expect(version, name).toMatch(/^\d+\.\d+\.\d+$/);
    }
  });

  it('publishes with provenance', () => {
    expect(pkg.publishConfig).toEqual({ access: 'public', provenance: true });
  });
});
