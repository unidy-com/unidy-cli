import { readFile, realpath, stat } from 'node:fs/promises';
import { basename, isAbsolute } from 'node:path';
import type { Files } from './tools.ts';

// The files that can be added: a regular file, by its absolute path, up to the size Unidy takes
// (`maxBytes` asks it). A symbolic link is followed to its real path, which is what is read and
// what the person sees.
export function localFiles(maxBytes: () => Promise<number>): Files {
  return {
    async read(path) {
      if (!isAbsolute(path)) return undefined;
      try {
        const real = await realpath(path);
        const s = await stat(real);
        if (!s.isFile() || s.size > (await maxBytes())) return undefined;
        return { path: real, name: basename(real), bytes: await readFile(real) };
      } catch {
        return undefined;
      }
    },
  };
}

const MIME: Readonly<Record<string, string>> = {
  pdf: 'application/pdf',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  heic: 'image/heic',
  webp: 'image/webp',
  txt: 'text/plain',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
};

// What a file is, from its name; core checks the content itself.
export function mimeType(name: string): string {
  return MIME[name.split('.').pop()?.toLowerCase() ?? ''] ?? 'application/octet-stream';
}

// The extension of a type, when unidy knows it.
export function extensionOf(type: string): string | undefined {
  if (type === 'image/jpeg') return 'jpg';
  return Object.entries(MIME).find(([, known]) => known === type)?.[0];
}
