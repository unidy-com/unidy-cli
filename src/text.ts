import { en } from './texts/en.ts';

export type TextKey = keyof typeof en;

// Returns the text for a key, with {name} placeholders filled from vars.
export function text(key: TextKey, vars: Readonly<Record<string, string | number>> = {}): string {
  return en[key].replace(/\{(\w+)\}/g, (_, name: string) => {
    const value = vars[name];
    if (value === undefined) throw new Error(`text ${key} needs {${name}}`);
    return String(value);
  });
}
