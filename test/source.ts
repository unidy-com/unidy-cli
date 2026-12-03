import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

export const ROOT = new URL('..', import.meta.url).pathname;

// Every source file shipped in the package, with its path relative to src/.
export function sources(): { path: string; code: string }[] {
  const dir = join(ROOT, 'src');
  return (readdirSync(dir, { recursive: true }) as string[])
    .filter((f) => f.endsWith('.ts'))
    .map((f) => ({ path: relative(dir, join(dir, f)), code: readFileSync(join(dir, f), 'utf8') }));
}
