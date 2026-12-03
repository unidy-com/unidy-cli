import type { Card } from '../core/core.ts';
import { pick } from '../pick.ts';
import { plain } from '../plain.ts';
import { table } from '../table.ts';
import { text } from '../text.ts';
import type { Context, Input, Result } from '../types.ts';
import { coreOf, labelledData, listed } from './core.ts';

function cardData(c: Card) {
  return { id: c.id, name: c.name, phones: labelledData(c.phones), emails: labelledData(c.emails), links: labelledData(c.links) };
}

export async function cardList(ctx: Context): Promise<Result> {
  const cards = await (await coreOf(ctx)).cards();
  if (cards.length === 0) return { lines: [text('card.none')], data: { cards: [] } };
  return {
    lines: table([[text('label.name'), text('col.id')], ...cards.map((c) => [plain(c.name, 80), plain(c.id, 64)])]),
    data: { cards: cards.map(cardData) },
  };
}

export async function cardShow(ctx: Context, input: Input): Promise<Result> {
  const card = pick(await (await coreOf(ctx)).cards(), input.positionals[0] as string, (c) => c.name, 'card');
  const rows = [...listed(text('label.phones'), card.phones), ...listed(text('label.emails'), card.emails), ...listed(text('label.links'), card.links)];
  return { lines: [plain(card.name, 80), ...(rows.length === 0 ? [text('card.empty')] : table(rows))], data: { card: cardData(card) } };
}
