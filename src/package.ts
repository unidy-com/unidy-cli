import { readFileSync } from 'node:fs';

interface Manifest {
  name: string;
  version: string;
}

// The published package.json, one level above both src/ and dist/.
export const manifest: Manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as Manifest;
