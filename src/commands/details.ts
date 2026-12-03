import { makeChange } from '../change.ts';
import type { Details } from '../core/core.ts';
import { many, one } from '../input.ts';
import { plain } from '../plain.ts';
import { table } from '../table.ts';
import { text } from '../text.ts';
import { CommandError, UsageError, type Context, type Input, type Result } from '../types.ts';
import { coreOf, labelledData, listed } from './core.ts';

function detailsData(d: Details) {
  return {
    name: d.name,
    ...(d.birthDate === undefined ? {} : { birth_date: d.birthDate }),
    emails: labelledData(d.emails),
    phones: labelledData(d.phones),
    addresses: labelledData(d.addresses),
  };
}

function shown(d: Details): string[] {
  return table([
    [text('label.name'), plain(d.name, 120)],
    ...(d.birthDate === undefined ? [] : [[text('label.birthDate'), plain(d.birthDate, 20)]]),
    ...listed(text('label.emails'), d.emails),
    ...listed(text('label.phones'), d.phones),
    ...listed(text('label.addresses'), d.addresses),
  ]);
}

export async function detailsShow(ctx: Context): Promise<Result> {
  const details = await (await coreOf(ctx)).details();
  return { lines: shown(details), data: { details: detailsData(details) } };
}

export async function detailsUpdate(ctx: Context, input: Input): Promise<Result> {
  const name = one(input, 'name');
  const birthDate = one(input, 'birth-date');
  const add = { phones: many(input, 'add-phone'), emails: many(input, 'add-email'), addresses: many(input, 'add-address') };
  const remove = { phones: many(input, 'remove-phone'), emails: many(input, 'remove-email'), addresses: many(input, 'remove-address') };
  const lists = [...Object.values(add), ...Object.values(remove)];
  if (name === undefined && birthDate === undefined && lists.every((l) => l.length === 0)) throw new UsageError(text('details.nothingToChange'));
  const core = await coreOf(ctx);
  const done = await makeChange(ctx, input, core, {
    action: 'details.update',
    ...(name === undefined ? {} : { name }),
    ...(birthDate === undefined ? {} : { birthDate }),
    add,
    remove,
  });
  if (done.action !== 'details.update') throw new CommandError(text('api.failed'));
  return { lines: [text('details.updated'), ...shown(done.details)], data: { details: detailsData(done.details) } };
}
