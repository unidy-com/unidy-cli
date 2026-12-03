#!/usr/bin/env node
import { homedir, hostname } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import { openHelper } from './helper/index.ts';
import { run } from './main.ts';

// A question is asked only of a person at a terminal, never of a pipe or a script's input, and on
// the error output, so the answer of a command stays what its output carries.
async function prompt(question: string): Promise<string> {
  const lines = createInterface({ input: process.stdin, output: process.stderr });
  try {
    return await lines.question(question);
  } finally {
    lines.close();
  }
}

process.exitCode = await run(process.argv.slice(2), {
  io: {
    out: (line) => process.stdout.write(`${line}\n`),
    err: (line) => process.stderr.write(`${line}\n`),
  },
  fetch: globalThis.fetch,
  getuid: process.getuid?.bind(process),
  openHelper: () => openHelper(),
  prompt: process.stdin.isTTY && process.stderr.isTTY ? prompt : undefined,
  now: Date.now,
  sleep: (ms) => sleep(ms),
  hostname,
  stdin: process.stdin,
  cwd: process.cwd(),
  stateDir: join(homedir(), '.unidy'),
  locale: Intl.DateTimeFormat().resolvedOptions().locale,
});
