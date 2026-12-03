import { readFile, realpath, stat } from 'node:fs/promises';
import { basename, isAbsolute } from 'node:path';
import type { Files } from './tools.ts';

// The files add_document may read: a regular file, by its absolute path, up to `maxBytes`. A
// symbolic link is followed to its real path, which is what is read and what the person sees.
export function localFiles(maxBytes: number): Files {
  return {
    async read(path) {
      if (!isAbsolute(path)) return undefined;
      try {
        const real = await realpath(path);
        const s = await stat(real);
        if (!s.isFile() || s.size > maxBytes) return undefined;
        return { path: real, name: basename(real), bytes: await readFile(real) };
      } catch {
        return undefined;
      }
    },
  };
}
