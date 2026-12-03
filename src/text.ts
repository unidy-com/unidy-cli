import { ca } from './texts/ca.ts';
import { en } from './texts/en.ts';
import { es } from './texts/es.ts';

export type TextKey = keyof typeof en;
export type Catalog = Readonly<Record<TextKey, string>>;
export type Language = 'en' | 'es' | 'ca';

export const CATALOGS: Readonly<Record<Language, Catalog>> = { en, es, ca };

let current: Language = 'en';

// unidy speaks the language of the person's system: English, Spanish or Catalan.
export function setLanguage(locale: string): void {
  const code = locale.toLowerCase().split(/[-_.]/)[0];
  current = code === 'es' || code === 'ca' ? code : 'en';
}

export function language(): Language {
  return current;
}

// Returns the text for a key, with {name} placeholders filled from vars.
export function text(key: TextKey, vars: Readonly<Record<string, string | number>> = {}): string {
  return CATALOGS[current][key].replace(/\{(\w+)\}/g, (_, name: string) => {
    const value = vars[name];
    if (value === undefined) throw new Error(`text ${key} needs {${name}}`);
    return String(value);
  });
}
