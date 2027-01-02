import { makeChange } from '../change.ts';
import type { Contact, ContactFields } from '../core/core.ts';
import { many, one } from '../input.ts';
import { pick } from '../pick.ts';
import { plain } from '../plain.ts';
import { table } from '../table.ts';
import { text } from '../text.ts';
import { CommandError, UsageError, type Context, type Input, type Result } from '../types.ts';
import { coreOf, inline, labelledData, newValue } from './core.ts';

function contactData(c: Contact) {
  return { id: c.id, name: c.name, phones: labelledData(c.phones), emails: labelledData(c.emails) };
}

export async function contactsList(ctx: Context, input: Input): Promise<Result> {
  const { contacts, more } = await (await coreOf(ctx)).contacts(input.positionals[0]);
  if (contacts.length === 0) return { lines: [input.positionals[0] === undefined ? text('contacts.none') : text('pick.none.contact', { typed: plain(input.positionals[0], 80) })], data: { contacts: [] } };
  const head = [text('label.name'), text('label.phones'), text('label.emails'), text('col.id')];
  return {
    lines: [...table([head, ...contacts.map((c) => [plain(c.name, 80), inline(c.phones), inline(c.emails), plain(c.id, 64)])]), ...(more ? [text('contacts.more')] : [])],
    data: { contacts: contacts.map(contactData), ...(more ? { more: true } : {}) },
  };
}

// Only what the person gave.
function given(input: Input): ContactFields {
  const firstName = one(input, 'first-name');
  const lastName = one(input, 'last-name');
  const company = one(input, 'company');
  const phones = many(input, 'phone').map(newValue);
  const emails = many(input, 'email').map(newValue);
  return {
    ...(firstName === undefined ? {} : { firstName }),
    ...(lastName === undefined ? {} : { lastName }),
    ...(company === undefined ? {} : { company }),
    ...(phones.length === 0 ? {} : { phones }),
    ...(emails.length === 0 ? {} : { emails }),
  };
}

export async function contactsAdd(ctx: Context, input: Input): Promise<Result> {
  const fields = given(input);
  if ((fields.firstName ?? fields.lastName ?? fields.company) === undefined) throw new UsageError(text('contacts.needsName'));
  const core = await coreOf(ctx);
  const done = await makeChange(ctx, input, core, { action: 'contact.add', ...fields });
  if (done.action !== 'contact.add') throw new CommandError(text('api.failed'));
  return { lines: [text('contacts.added', { name: plain(done.contact.name, 80) })], data: { contact: contactData(done.contact) } };
}

// Adds the phones and emails given and sets the names and company given; removes nothing.
export async function contactsUpdate(ctx: Context, input: Input): Promise<Result> {
  const fields = given(input);
  if (Object.keys(fields).length === 0) throw new UsageError(text('contacts.nothingToChange'));
  const core = await coreOf(ctx);
  const contact = pick((await core.contacts(undefined)).contacts, input.positionals[0] as string, (c) => c.name, 'contact');
  const done = await makeChange(ctx, input, core, { action: 'contact.update', contactId: contact.id, ...fields });
  if (done.action !== 'contact.update') throw new CommandError(text('api.failed'));
  return { lines: [text('contacts.updated', { name: plain(done.contact.name, 80) })], data: { contact: contactData(done.contact) } };
}
