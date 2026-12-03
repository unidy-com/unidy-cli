import type { Deps } from '../src/types.ts';

export interface Captured {
  deps: Deps;
  out: string[];
  err: string[];
}

export function capture(options: { uid?: number | undefined; fetch?: typeof fetch } = {}): Captured {
  const out: string[] = [];
  const err: string[] = [];
  const uid = 'uid' in options ? options.uid : 501;
  return {
    out,
    err,
    deps: {
      io: { out: (l) => out.push(l), err: (l) => err.push(l) },
      fetch: options.fetch ?? (() => Promise.reject(new Error('no network in tests'))),
      getuid: uid === undefined ? undefined : () => uid,
    },
  };
}
