import { existsSync, mkdirSync, mkdtempSync, readdirSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { describe, expect, it } from 'vitest';
import { withLock } from '../src/session/lock.ts';

const sleep = (ms: number): Promise<void> => wait(Math.min(ms, 2)).then(() => undefined);

describe('the renewal lock', () => {
  it('lets one run at a time, and leaves nothing behind', async () => {
    const dir = join(mkdtempSync(join(tmpdir(), 'unidy-lock-')), 'state');
    const path = join(dir, 'renew.lock');
    let inside = 0;
    let most = 0;
    const order: number[] = [];
    await Promise.all(
      [1, 2, 3, 4].map((n) =>
        withLock(path, sleep, Date.now, async () => {
          most = Math.max(most, ++inside);
          await wait(5);
          order.push(n);
          inside--;
        }),
      ),
    );
    expect(most).toBe(1);
    expect(order).toHaveLength(4);
    expect(readdirSync(dir)).toEqual([]);
  });

  it('frees the lock when the work fails', async () => {
    const path = join(mkdtempSync(join(tmpdir(), 'unidy-lock-')), 'renew.lock');
    await expect(withLock(path, sleep, Date.now, () => Promise.reject(new Error('no')))).rejects.toThrow('no');
    expect(existsSync(path)).toBe(false);
  });

  it('takes over a lock left by a run that died', async () => {
    const path = join(mkdtempSync(join(tmpdir(), 'unidy-lock-')), 'renew.lock');
    mkdirSync(path);
    const longAgo = new Date(Date.now() - 10 * 60_000);
    utimesSync(path, longAgo, longAgo);
    expect(await withLock(path, sleep, Date.now, async () => 'ran')).toBe('ran');
    expect(existsSync(path)).toBe(false);
  });
});
