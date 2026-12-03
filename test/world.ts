import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { run } from '../src/main.ts';
import { capture, type Options } from './deps.ts';
import { FakeApi } from './fake-api.ts';
import { FakeCore, statementKey } from './fake-core.ts';
import { FakeIdentity } from './fake-identity.ts';
import { MAC, MemoryComputer, type Computer } from './memory-helper.ts';

// A person, a computer and Unidy: time moves only when unidy waits.
export function world(computer: Computer = MAC, options: Options = {}) {
  let nowMs = Date.UTC(2026, 11, 2, 10, 0, 0);
  const now = (): number => nowMs;
  const id = new FakeIdentity(now);
  const core = new FakeCore(undefined);
  const api = new FakeApi(core);
  id.api = api.handle;
  const mac = new MemoryComputer(computer);
  mac.statementKey = statementKey.publicKey;
  const stateDir = mkdtempSync(join(tmpdir(), 'unidy-state-'));
  const cwd = mkdtempSync(join(tmpdir(), 'unidy-cwd-'));
  // What the person does while unidy waits, one entry per wait.
  const meanwhile: (() => void)[] = [];
  const waits: number[] = [];
  const clock = {
    now,
    sleep: async (ms: number) => {
      waits.push(ms);
      nowMs += ms;
      meanwhile.shift()?.();
    },
  };
  const unidy = async (argv: string[], more: Options = {}) => {
    const c = capture({ fetch: id.fetch, helper: mac.open, clock, stateDir, cwd, ...options, ...more });
    const exit = await run(argv, c.deps);
    return { exit, out: c.out, err: c.err };
  };
  const signIn = async (argv: string[] = ['login'], more: Options = {}) => {
    meanwhile.push(() => id.allow());
    return unidy(argv, more);
  };
  return { id, core, api, mac, cwd, stateDir, unidy, signIn, meanwhile, waits, pass: (ms: number) => (nowMs += ms) };
}
