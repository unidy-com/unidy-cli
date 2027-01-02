import type { Core, Labelled, NewValue } from '../core/core.ts';
import { HttpCore } from '../core/http.ts';
import { plain } from '../plain.ts';
import { CLI } from '../session/profile.ts';
import { Session } from '../session/session.ts';
import { text } from '../text.ts';
import type { Context } from '../types.ts';

// Unidy's API on unidy's own sign-in.
export async function coreOf(ctx: Context): Promise<Core> {
  const { helper } = await ctx.helper();
  return new HttpCore(new Session(helper, ctx.http, ctx.clock, CLI, ctx.stateDir), ctx.clock);
}

// A phone number or an email as it is typed, with its label before it when it has one:
// `work:+34 600 000 000`. Core knows which labels there are.
export function newValue(typed: string): NewValue {
  const [, label, value] = /^([a-z]+):(.+)$/.exec(typed) ?? [];
  return label === undefined || value === undefined ? { value: typed } : { value, label };
}

// What is said after a value: its label, and that it is kept as the person wrote it.
function notes(l: Labelled): string {
  return [...(l.label === undefined ? [] : [plain(l.label, 40)]), ...(l.asWritten ? [text('label.asWritten')] : [])].join(', ');
}

// Phone numbers, emails or links on one line, each with its notes when it has any.
export function inline(items: readonly Labelled[]): string {
  return items.map((l) => (notes(l) === '' ? plain(l.value) : `${plain(l.value)} (${notes(l)})`)).join(', ');
}

// The same, one per row under a heading.
export function listed(heading: string, items: readonly Labelled[]): string[][] {
  return items.length === 0 ? [] : [[heading], ...items.map((l) => [`  ${plain(l.value)}`, notes(l)])];
}

export function labelledData(items: readonly Labelled[]) {
  return items.map((l) => ({ value: l.value, ...(l.label === undefined ? {} : { label: l.label }), ...(l.asWritten ? { as_written: true } : {}) }));
}
