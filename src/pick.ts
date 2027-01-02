import { plain } from './plain.ts';
import { table } from './table.ts';
import { text } from './text.ts';
import { CommandError } from './types.ts';

export type Kind = 'document' | 'contact' | 'card' | 'share' | 'address';

// The one thing the person means by what they typed: its id, its name, or a part of its name
// that only one has. Several matches are listed with their ids; nothing is ever guessed.
export function pick<T extends { id: string }>(items: readonly T[], typed: string, nameOf: (item: T) => string, kind: Kind): T {
  const wanted = fold(typed);
  const byId = items.find((item) => item.id === typed);
  if (byId !== undefined) return byId;
  const named = items.filter((item) => fold(nameOf(item)) === wanted);
  const found = named.length > 0 ? named : items.filter((item) => fold(nameOf(item)).includes(wanted));
  if (found.length === 1) return found[0] as T;
  if (found.length === 0) throw new CommandError(none(kind, plain(typed, 80)));
  const rows = found.map((item) => [plain(nameOf(item), 80), plain(item.id, 64)]);
  throw new CommandError([text('pick.several', { typed: plain(typed, 80) }), ...table(rows, '  ')].join('\n'));
}

function fold(value: string): string {
  return value.trim().toLowerCase();
}

function none(kind: Kind, typed: string): string {
  switch (kind) {
    case 'document':
      return text('pick.none.document', { typed });
    case 'contact':
      return text('pick.none.contact', { typed });
    case 'card':
      return text('pick.none.card', { typed });
    case 'share':
      return text('pick.none.share', { typed });
    case 'address':
      return text('pick.none.address', { typed });
  }
}
