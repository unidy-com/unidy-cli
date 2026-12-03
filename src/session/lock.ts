import { randomBytes } from 'node:crypto';
import { mkdir, rename, rmdir, stat } from 'node:fs/promises';
import { dirname } from 'node:path';

const STALE_MS = 30_000;
const STEP_MS = 100;

// One unidy at a time renews the session: each renewal replaces the refresh token, and Unidy ends
// a session whose earlier token comes back. The lock is an empty folder, holding nothing; one left
// by a run that died is taken over, by one unidy only (a rename succeeds once).
export async function withLock<T>(path: string, sleep: (ms: number) => Promise<void>, nowMs: () => number, run: () => Promise<T>): Promise<T> {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const giveUpAt = nowMs() + 2 * STALE_MS;
  for (;;) {
    try {
      await mkdir(path, { mode: 0o700 });
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      const held = await stat(path).catch(() => undefined);
      if (held !== undefined && nowMs() - held.mtimeMs > STALE_MS) {
        const aside = `${path}.${randomBytes(6).toString('hex')}`;
        await rename(path, aside)
          .then(() => rmdir(aside))
          .catch(() => undefined);
      } else if (nowMs() > giveUpAt) throw error;
      else await sleep(STEP_MS);
    }
  }
  try {
    return await run();
  } finally {
    await rmdir(path).catch(() => undefined);
  }
}
