import { manifest } from '../package.ts';
import { text } from '../text.ts';
import type { Context, Input, Result } from '../types.ts';

const REGISTRY = 'https://registry.npmjs.org';
const TIMEOUT_MS = 5000;

// Says the version, and with --check whether a newer one exists. It never installs anything:
// it prints the command for the person to run.
export async function version(ctx: Context, input: Input): Promise<Result> {
  const current = manifest.version;
  if (input.values.check !== true) return { lines: [text('version.current', { version: current })], data: { version: current } };
  const latest = await latestVersion(ctx);
  if (latest === undefined) {
    return { lines: [text('version.current', { version: current }), text('version.unreachable')], data: { version: current, latest: null } };
  }
  const newer = compare(latest, current) > 0;
  return {
    lines: [text('version.current', { version: current }), newer ? text('version.newer', { latest }) : text('version.latest')],
    data: { version: current, latest, newer },
  };
}

async function latestVersion(ctx: Context): Promise<string | undefined> {
  try {
    const response = await ctx.http.request('GET', `${REGISTRY}/${manifest.name.replace('/', '%2f')}/latest`, {
      headers: { accept: 'application/json' },
      timeoutMs: TIMEOUT_MS,
    });
    if (!response.ok) return undefined;
    const body = (await response.json()) as { version?: unknown };
    return typeof body.version === 'string' && parseVersion(body.version) !== undefined ? body.version : undefined;
  } catch {
    return undefined;
  }
}

// Compares two release versions (major.minor.patch); a pre-release is never offered.
export function compare(a: string, b: string): number {
  const x = parseVersion(a);
  const y = parseVersion(b);
  if (x === undefined || y === undefined) return 0;
  for (let i = 0; i < 3; i++) {
    const d = (x[i] as number) - (y[i] as number);
    if (d !== 0) return d;
  }
  return 0;
}

function parseVersion(v: string): [number, number, number] | undefined {
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(v);
  return m === null ? undefined : [Number(m[1]), Number(m[2]), Number(m[3])];
}
