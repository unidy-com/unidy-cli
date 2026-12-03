import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';

// The error codes the helper answers (native/PROTOCOL.md).
export type HelperCode = 'not_found' | 'exists' | 'denied' | 'untrusted' | 'unavailable' | 'bad_request' | 'failed';

export class HelperError extends Error {
  constructor(readonly code: HelperCode | 'stopped') {
    super(`helper: ${code}`);
  }
}

export interface Channel {
  call(op: string, params: Record<string, unknown>, timeoutMs: number | undefined): Promise<Record<string, unknown>>;
  close(): void;
}

// What the helper needs to find the person's session, and nothing else of unidy's environment:
// on Linux where the keyring's bus and the display are, on Windows where the system is.
const PASSED: Readonly<Record<string, readonly string[]>> = {
  linux: ['DBUS_SESSION_BUS_ADDRESS', 'XDG_RUNTIME_DIR', 'DISPLAY', 'WAYLAND_DISPLAY', 'XAUTHORITY'],
  win32: ['SystemRoot'],
};

export function helperEnvironment(platform: string, all: Readonly<Record<string, string | undefined>>): Record<string, string> {
  const passed: Record<string, string> = {};
  for (const name of PASSED[platform] ?? []) {
    const value = all[name];
    if (value !== undefined) passed[name] = value;
  }
  return passed;
}

// Runs the helper and speaks to it one JSON line per request and answer. Nothing goes in its
// arguments, and its environment is only `helperEnvironment`: every value, secrets included,
// travels on its stdin.
export function startHelper(executable: string, env: Record<string, string> = helperEnvironment(process.platform, process.env)): Channel {
  const child = spawn(executable, [], { stdio: ['pipe', 'pipe', 'ignore'], env, windowsHide: true });
  const pending = new Map<number, { resolve: (v: Record<string, unknown>) => void; reject: (e: Error) => void }>();
  let next = 1;
  let stopped = false;
  const stop = () => {
    stopped = true;
    for (const p of pending.values()) p.reject(new HelperError('stopped'));
    pending.clear();
  };
  child.on('error', stop);
  child.on('exit', stop);
  child.stdin.on('error', stop);
  createInterface({ input: child.stdout }).on('line', (line) => {
    let answer: Record<string, unknown>;
    try {
      answer = JSON.parse(line) as Record<string, unknown>;
    } catch {
      return;
    }
    const waiting = typeof answer.id === 'number' ? pending.get(answer.id) : undefined;
    if (waiting === undefined) return;
    pending.delete(answer.id as number);
    if (answer.ok === true) waiting.resolve(answer);
    else waiting.reject(new HelperError(codeOf(answer.error)));
  });
  return {
    call(op, params, timeoutMs) {
      if (stopped) return Promise.reject(new HelperError('stopped'));
      const id = next++;
      return new Promise((resolve, reject) => {
        const timer = timeoutMs === undefined ? undefined : setTimeout(() => {
          pending.delete(id);
          reject(new HelperError('failed'));
        }, timeoutMs);
        const settle = <T>(f: (v: T) => void) => (v: T) => {
          if (timer !== undefined) clearTimeout(timer);
          f(v);
        };
        pending.set(id, { resolve: settle(resolve), reject: settle(reject) });
        child.stdin.write(`${JSON.stringify({ ...params, id, op })}\n`);
      });
    },
    close() {
      child.stdin.end();
    },
  };
}

const CODES: readonly HelperCode[] = ['not_found', 'exists', 'denied', 'untrusted', 'unavailable', 'bad_request', 'failed'];

function codeOf(value: unknown): HelperCode {
  return CODES.find((c) => c === value) ?? 'failed';
}
