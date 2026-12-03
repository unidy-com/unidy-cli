import type { Core, Labelled } from '../core/core.ts';
import { HttpCore } from '../core/http.ts';
import { plain } from '../plain.ts';
import { CLI } from '../session/profile.ts';
import { Session } from '../session/session.ts';
import type { Context } from '../types.ts';

// Unidy's API on unidy's own sign-in.
export async function coreOf(ctx: Context): Promise<Core> {
  const { helper } = await ctx.helper();
  return new HttpCore(new Session(helper, ctx.http, ctx.clock, CLI, ctx.stateDir), ctx.clock);
}

// Phone numbers, emails or links on one line, each with its label when it has one.
export function inline(items: readonly Labelled[]): string {
  return items.map((l) => (l.label === undefined ? plain(l.value) : `${plain(l.value)} (${plain(l.label, 40)})`)).join(', ');
}

// The same, one per row under a heading.
export function listed(heading: string, items: readonly Labelled[]): string[][] {
  return items.length === 0 ? [] : [[heading], ...items.map((l) => [`  ${plain(l.value)}`, l.label === undefined ? '' : plain(l.label, 40)])];
}

export function labelledData(items: readonly Labelled[]): Labelled[] {
  return items.map((l) => (l.label === undefined ? { value: l.value } : { value: l.value, label: l.label }));
}
