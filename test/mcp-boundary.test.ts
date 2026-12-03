import { readFileSync } from 'node:fs';
import { dirname, join, normalize, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ROOT } from './source.ts';

// unidy mcp without the keyring, by construction (A1): from the module that builds the whole of
// it, follow every import that carries code and list the files reached. A new import of anything
// else, such as a vault, the clipboard or unidy's own helper, fails here first.
const ENTRY = ['src/mcp/run.ts'];
const ALLOWED = [
  /^src\/mcp\//,
  /^src\/core\//,
  /^src\/session\//,
  /^src\/helper\/client\.ts$/,
  /^src\/(http|plain|types|package|text)\.ts$/,
  /^src\/texts\//,
];

function closure(entries: string[]): Set<string> {
  const seen = new Set<string>();
  const queue = [...entries];
  while (queue.length > 0) {
    const file = queue.pop() as string;
    if (seen.has(file)) continue;
    seen.add(file);
    // An `import type` carries no code: it is erased when unidy is built.
    const code = readFileSync(join(ROOT, file), 'utf8').replace(/^import type [^;]*;$/gm, '');
    for (const m of code.matchAll(/(?:from|import)\s*\(?\s*'(\.[^']+)'/g)) {
      queue.push(relative(ROOT, normalize(join(ROOT, dirname(file), m[1] as string))));
    }
  }
  return seen;
}

describe('unidy mcp has no path to a secret', () => {
  const reached = [...closure(ENTRY)].sort();

  it('reaches every module of unidy mcp', () => {
    for (const file of ['src/mcp/server.ts', 'src/mcp/tools.ts', 'src/mcp/approve.ts', 'src/mcp/files.ts', 'src/mcp/keychain.ts']) expect(reached).toContain(file);
  });

  it('imports only its own modules, its sign-in, core, the helper channel and the texts', () => {
    for (const file of reached) expect(ALLOWED.some((a) => a.test(file)), file).toBe(true);
    expect(reached).not.toContain('src/helper/helper.ts');
  });

  it('uses the helper only to restrict it, for its own sign-in, and to approve with its approval key', () => {
    const calls = reached.flatMap((file) => [...readFileSync(join(ROOT, file), 'utf8').matchAll(/\.call\(\s*'([^']+)'/g)].map((m) => m[1]));
    expect(calls.sort()).toEqual(['approval.delete', 'approve', 'item.delete', 'item.get', 'item.set', 'key.delete', 'key.sign', 'restrict']);
  });
});
