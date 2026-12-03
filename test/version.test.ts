import { describe, expect, it } from 'vitest';
import { compare } from '../src/commands/version.ts';
import { EXIT_OK, run } from '../src/main.ts';
import { manifest } from '../src/package.ts';
import { capture } from './deps.ts';

function registry(body: unknown, status = 200): typeof fetch {
  return async (url) => {
    expect(String(url)).toBe('https://registry.npmjs.org/@unidy%2fcli/latest');
    return new Response(JSON.stringify(body), { status });
  };
}

describe('unidy version', () => {
  it('says the version without asking the network', async () => {
    const c = capture();
    expect(await run(['version'], c.deps)).toBe(EXIT_OK);
    expect(c.out).toEqual([`unidy ${manifest.version}`]);
  });

  it('prints the command to update when a newer version exists, and runs nothing', async () => {
    const c = capture({ fetch: registry({ version: '99.0.0' }) });
    expect(await run(['version', '--check'], c.deps)).toBe(EXIT_OK);
    expect(c.out).toEqual([
      `unidy ${manifest.version}`,
      'unidy 99.0.0 is available. To update, run: npm install -g @unidy/cli@99.0.0',
    ]);
  });

  it('says when this is the latest', async () => {
    const c = capture({ fetch: registry({ version: manifest.version }) });
    await run(['version', '--check', '--json'], c.deps);
    expect(JSON.parse(c.out.join('\n'))).toEqual({ version: manifest.version, latest: manifest.version, newer: false });
  });

  it.each([
    ['an error status', registry({}, 503)],
    ['no answer', (() => Promise.reject(new Error('offline'))) as typeof fetch],
    ['a version that is not a release', registry({ version: '9.0.0-beta.1' })],
    ['a body without a version', registry({ name: 'x' })],
  ])('says the check could not be made after %s', async (_, fetchFn) => {
    const c = capture({ fetch: fetchFn });
    expect(await run(['version', '--check'], c.deps)).toBe(EXIT_OK);
    expect(c.out[1]).toBe('The npm registry did not answer, so unidy could not check for a newer version. Try again later.');
  });

  it.each([
    ['1.2.3', '1.2.3', 0],
    ['1.10.0', '1.9.9', 1],
    ['0.9.0', '1.0.0', -1],
    ['2.0.0', '1.99.99', 1],
  ])('compares %s with %s', (a, b, sign) => {
    expect(Math.sign(compare(a, b))).toBe(sign);
  });
});
