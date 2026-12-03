import { readFileSync } from 'node:fs';
import { dirname, join, normalize, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ROOT } from './source.ts';

// unidy mcp without the keyring, by construction (A1): from its modules, follow every import and
// list the files reached. A new import of anything else, such as a vault, the clipboard or
// unidy's own session, fails here first.
const ENTRY = ['src/mcp/server.ts', 'src/mcp/tools.ts', 'src/mcp/approve.ts', 'src/mcp/files.ts', 'src/mcp/core.ts'];
const ALLOWED = [/^src\/mcp\//, /^src\/helper\/client\.ts$/, /^src\/text\.ts$/, /^src\/texts\//, /^src\/package\.ts$/];

function closure(entries: string[]): Set<string> {
  const seen = new Set<string>();
  const queue = [...entries];
  while (queue.length > 0) {
    const file = queue.pop() as string;
    if (seen.has(file)) continue;
    seen.add(file);
    const code = readFileSync(join(ROOT, file), 'utf8');
    for (const m of code.matchAll(/(?:from|import)\s*\(?\s*'(\.[^']+)'/g)) {
      queue.push(relative(ROOT, normalize(join(ROOT, dirname(file), m[1] as string))));
    }
  }
  return seen;
}

describe('unidy mcp has no path to a secret', () => {
  const reached = [...closure(ENTRY)].sort();

  it('imports only its own modules, the helper channel and the texts', () => {
    for (const file of reached) expect(ALLOWED.some((a) => a.test(file)), file).toBe(true);
  });

  it('uses the helper only to restrict it and to approve with the approval key', () => {
    const calls = reached.flatMap((file) => [...readFileSync(join(ROOT, file), 'utf8').matchAll(/\.call\('([^']+)'/g)].map((m) => m[1]));
    expect(calls.sort()).toEqual(['approve', 'restrict']);
  });
});
