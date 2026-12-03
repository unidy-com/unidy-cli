import { makeChange } from '../change.ts';
import type { Contact } from '../core/core.ts';
import { many, one } from '../input.ts';
import { pick } from '../pick.ts';
import { plain } from '../plain.ts';
import { table } from '../table.ts';
import { text } from '../text.ts';
import { CommandError, UsageError, type Context, type Input, type Result } from '../types.ts';
import { coreOf, inline, labelledData } from './core.ts';

function contactData(c: Contact) {
  return { id: c.id, name: c.name, phones: labelledData(c.phones), emails: labelledData(c.emails) };
}

export async function contactsList(ctx: Context, input: Input): Promise<Result> {
  const contacts = await (await coreOf(ctx)).contacts(input.positionals[0]);
  if (contacts.length === 0) return { lines: [input.positionals[0] === undefined ? text('contacts.none') : text('pick.none.contact', { typed: plain(input.positionals[0], 80) })], data: { contacts: [] } };
  const head = [text('label.name'), text('label.phones'), text('label.emails'), text('col.id')];
  return {
    lines: table([head, ...contacts.map((c) => [plain(c.name, 80), inline(c.phones), inline(c.emails), plain(c.id, 64)])]),
    data: { contacts: contacts.map(contactData) },
  };
}

export async function contactsAdd(ctx: Context, input: Input): Promise<Result> {
  const name = one(input, 'name');
  if (name === undefined) throw new UsageError(text('usage.needsOption', { command: 'unidy contacts add', option: '--name', summary: text('opt.contactName') }));
  const core = await coreOf(ctx);
  const done = await makeChange(ctx, input, core, { action: 'contact.add', name, phones: many(input, 'phone'), emails: many(input, 'email') });
  if (done.action !== 'contact.add') throw new CommandError(text('api.failed'));
  return { lines: [text('contacts.added', { name: plain(done.contact.name, 80) })], data: { contact: contactData(done.contact) } };
}

// What is given replaces what the contact has; what is left out stays.
export async function contactsUpdate(ctx: Context, input: Input): Promise<Result> {
  const name = one(input, 'name');
  const phones = many(input, 'phone');
  const emails = many(input, 'email');
  if (name === undefined && phones.length === 0 && emails.length === 0) throw new UsageError(text('contacts.nothingToChange'));
  const core = await coreOf(ctx);
  const contact = pick(await core.contacts(undefined), input.positionals[0] as string, (c) => c.name, 'contact');
  const done = await makeChange(ctx, input, core, {
    action: 'contact.update',
    contactId: contact.id,
    name: name ?? contact.name,
    phones: phones.length > 0 ? phones : contact.phones.map((p) => p.value),
    emails: emails.length > 0 ? emails : contact.emails.map((e) => e.value),
  });
  if (done.action !== 'contact.update') throw new CommandError(text('api.failed'));
  return { lines: [text('contacts.updated', { name: plain(done.contact.name, 80) })], data: { contact: contactData(done.contact) } };
}
