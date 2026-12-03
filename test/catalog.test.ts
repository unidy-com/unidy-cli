import { describe, expect, it } from 'vitest';
import { CATALOGS, language, setLanguage, text } from '../src/text.ts';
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

  it('has no em dash, in any language', () => {
    for (const catalog of Object.values(CATALOGS)) for (const [key, value] of Object.entries(catalog)) expect(value, key).not.toContain('—');
  });

  it('says everything in Spanish and in Catalan too, with the same placeholders, commands and options', () => {
    const fixed = (value: string): string[] => [...value.matchAll(/\{\w+\}|`[^`]*`|--[a-z-]+|npm install -g \S+/g)].map((m) => m[0]).sort();
    for (const [name, catalog] of Object.entries(CATALOGS)) {
      expect(Object.keys(catalog), name).toEqual(Object.keys(en));
      for (const [key, value] of Object.entries(catalog)) expect(fixed(value), `${name} ${key}`).toEqual(fixed(en[key as keyof typeof en]));
    }
    // Written, not copied: a text equal to the English one is a name or a code.
    for (const name of ['es', 'ca'] as const) {
      const same = Object.entries(CATALOGS[name]).filter(([key, value]) => value === en[key as keyof typeof en]).map(([key]) => key);
      expect(same.sort(), name).toEqual(name === 'ca' ? ['arg.document', 'arg.text', 'col.document', 'col.id', 'version.current'] : ['col.id', 'version.current']);
    }
  });

  it("speaks the language of the person's system, and English for any other", () => {
    try {
      for (const [locale, expected] of [['es-ES', 'es'], ['ca_ES.UTF-8', 'ca'], ['ca', 'ca'], ['ES', 'es'], ['fr-FR', 'en'], ['C', 'en'], ['', 'en']] as const) {
        setLanguage(locale);
        expect(language(), locale).toBe(expected);
      }
      setLanguage('ca-ES');
      expect(text('cmd.version')).toBe('Mostra la versió d’unidy.');
    } finally {
      setLanguage('en');
    }
  });

  it('writes to the terminal only through the runner and the debug output', () => {
    const writers = sources()
      .filter(({ code }) => /\bio\.(out|err)\(|process\.std(out|err)/.test(code))
      .map(({ path }) => path)
      .sort();
    expect(writers).toEqual(['cli.ts', 'http.ts', 'main.ts']);
  });
});
