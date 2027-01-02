import { PassThrough, type Readable } from 'node:stream';
import type { Channel } from '../src/helper/client.ts';
import type { Deps } from '../src/types.ts';

export interface Captured {
  deps: Deps;
  out: string[];
  err: string[];
}

export interface Options {
  uid?: number | undefined;
  fetch?: typeof fetch;
  helper?: () => Channel;
  stdin?: Readable;
  cwd?: string;
  // What the person types at each question; none means there is no terminal to ask on.
  answers?: string[];
  clock?: { now: () => number; sleep: (ms: number) => Promise<void> };
  stateDir?: string;
  locale?: string;
  computerName?: string;
}

export function capture(options: Options = {}): Captured {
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
      openHelper:
        options.helper ??
        (() => {
          throw new Error('no helper in this test');
        }),
      prompt:
        options.answers === undefined
          ? undefined
          : async (question) => {
              err.push(question);
              return options.answers?.shift() ?? '';
            },
      now: options.clock?.now ?? Date.now,
      sleep: options.clock?.sleep ?? (() => Promise.resolve()),
      hostname: () => options.computerName ?? 'ana-laptop',
      stdin: options.stdin ?? new PassThrough().end(),
      cwd: options.cwd ?? '/nonexistent/unidy-test-cwd',
      stateDir: options.stateDir ?? '/nonexistent/unidy-test-state',
      locale: options.locale ?? 'en-US',
    },
  };
}
