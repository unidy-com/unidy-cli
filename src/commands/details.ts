import { makeChange } from '../change.ts';
import type { Details, NewAddress } from '../core/core.ts';
import { many, one } from '../input.ts';
import { pick } from '../pick.ts';
import { plain } from '../plain.ts';
import { table } from '../table.ts';
import { text } from '../text.ts';
import { CommandError, UsageError, type Context, type Input, type Result } from '../types.ts';
import { coreOf, labelledData, listed, newValue } from './core.ts';

function detailsData(d: Details) {
  return {
    name: d.name,
    ...(d.birthDate === undefined ? {} : { birth_date: d.birthDate }),
    emails: labelledData(d.emails),
    phones: labelledData(d.phones),
    addresses: labelledData(d.addresses).map((a, i) => ({ id: d.addresses[i]?.id, ...a })),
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

// One address in its parts, or none.
function newAddresses(input: Input): NewAddress[] {
  const lines = many(input, 'add-address');
  const city = one(input, 'city');
  const region = one(input, 'region');
  const postalCode = one(input, 'postal-code');
  const country = one(input, 'country')?.toUpperCase();
  if (lines.length === 0 && (city ?? region ?? postalCode ?? country) === undefined) return [];
  if (lines.length === 0 || city === undefined || country === undefined) throw new UsageError(text('details.needsAddress'));
  return [{ lines, city, ...(region === undefined ? {} : { region }), ...(postalCode === undefined ? {} : { postalCode }), country }];
}

export async function detailsUpdate(ctx: Context, input: Input): Promise<Result> {
  const [first, middle, last] = [one(input, 'first-name'), one(input, 'middle-name'), one(input, 'last-name')];
  const named = (first ?? middle ?? last) !== undefined;
  const birthDate = one(input, 'birth-date');
  const add = { phones: many(input, 'add-phone').map(newValue), emails: many(input, 'add-email').map(newValue), addresses: newAddresses(input) };
  const remove = { phones: many(input, 'remove-phone'), emails: many(input, 'remove-email'), addresses: many(input, 'remove-address') };
  const lists = [...Object.values(add), ...Object.values(remove)];
  if (!named && birthDate === undefined && lists.every((l) => l.length === 0)) throw new UsageError(text('details.nothingToChange'));
  const core = await coreOf(ctx);
  if (remove.addresses.length > 0) {
    const { addresses } = await core.details();
    remove.addresses = remove.addresses.map((typed) => pick(addresses, typed, (a) => a.value, 'address').id);
  }
  const done = await makeChange(ctx, input, core, {
    action: 'details.update',
    ...(named ? { name: { ...(first === undefined ? {} : { first }), ...(middle === undefined ? {} : { middle }), ...(last === undefined ? {} : { last }) } } : {}),
    ...(birthDate === undefined ? {} : { birthDate }),
    add,
    remove,
  });
  if (done.action !== 'details.update') throw new CommandError(text('api.failed'));
  return { lines: [text('details.updated'), ...shown(done.details)], data: { details: detailsData(done.details) } };
}
