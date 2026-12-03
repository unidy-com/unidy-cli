import { describe, expect, it } from 'vitest';
import { en } from '../src/texts/en.ts';
import { sources } from './source.ts';

const used = new Set(sources().filter(({ path }) => !path.startsWith('texts/')).flatMap(({ code }) => [...code.matchAll(/\btext\('([^']+)'/g)].map((m) => m[1] as string)));

describe('the catalog', () => {
  it('names every key literally', () => {
    for (const { path, code } of sources()) {
      if (path === 'text.ts') continue;
      expect(code, path).not.toMatch(/\btext\((?!')/);
    }
  });

  it('defines every key used', () => {
    for (const key of used) expect(Object.keys(en), key).toContain(key);
  });

  it('uses every key it defines', () => {
    for (const key of Object.keys(en)) expect([...used], key).toContain(key);
  });

  it('has no em dash', () => {
    for (const [key, value] of Object.entries(en)) expect(value, key).not.toContain('—');
  });

  it('writes to the terminal only through the runner and the debug output', () => {
    const writers = sources()
      .filter(({ code }) => /\bio\.(out|err)\(|process\.std(out|err)/.test(code))
      .map(({ path }) => path)
      .sort();
    expect(writers).toEqual(['cli.ts', 'http.ts', 'main.ts']);
  });
});
