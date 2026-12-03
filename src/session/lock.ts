import { randomBytes } from 'node:crypto';
import { mkdir, rename, rmdir, stat } from 'node:fs/promises';
import { dirname } from 'node:path';

// Far longer than anything done under the lock: a renewal or a sign-out is two requests of 20
// seconds at most, each once more when Unidy asks for its nonce.
const STALE_MS = 180_000;
const STEP_MS = 100;

// One unidy at a time changes the kept sign-in: each renewal replaces the refresh token, and Unidy
// ends a session whose earlier token comes back. The lock is an empty folder, holding nothing; one
// left by a run that died is taken over, by one unidy only (a rename succeeds once), and a run
// removes only the lock it made.
export async function withLock<T>(path: string, sleep: (ms: number) => Promise<void>, nowMs: () => number, run: () => Promise<T>): Promise<T> {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const giveUpAt = nowMs() + 2 * STALE_MS;
  let mine: { ino: number; birthtimeMs: number };
  for (;;) {
    try {
      await mkdir(path, { mode: 0o700 });
      mine = await stat(path);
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
    const now = await stat(path).catch(() => undefined);
    if (now !== undefined && now.ino === mine.ino && now.birthtimeMs === mine.birthtimeMs) await rmdir(path).catch(() => undefined);
  }
}
