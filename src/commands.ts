import { cardList, cardShow } from './commands/card.ts';
import { contactsAdd, contactsList, contactsUpdate } from './commands/contacts.ts';
import { detailsShow, detailsUpdate } from './commands/details.ts';
import { documentsAdd, documentsGet, documentsList } from './commands/documents.ts';
import { login } from './commands/login.ts';
import { logout } from './commands/logout.ts';
import { mcp } from './commands/mcp.ts';
import { shareDocument, shareEnd, shareList } from './commands/share.ts';
import { version } from './commands/version.ts';
import { whoami } from './commands/whoami.ts';
import { AGENT, CLI } from './session/profile.ts';
import { text } from './text.ts';
import type { Command, OptionSpec } from './types.ts';

// Options every command takes.
export function globalOptions(): OptionSpec[] {
  return [
    { name: 'json', type: 'boolean', summary: text('opt.json') },
    { name: 'debug', type: 'boolean', summary: text('opt.debug') },
    { name: 'allow-root', type: 'boolean', summary: text('opt.allowRoot') },
    { name: 'help', type: 'boolean', short: 'h', summary: text('opt.help') },
  ];
}

// No option takes a secret: a password or code typed as an argument would stay in the shell's
// history and in the list of processes. Secrets are read from the terminal, never from here.
export function commandTree(): Command {
  const yes: OptionSpec = { name: 'yes', type: 'boolean', summary: text('opt.yes') };
  const several = (name: string, value: string, summary: string): OptionSpec => ({ name, type: 'string', value, summary, multiple: true });
  const contactFields: OptionSpec[] = [
    { name: 'first-name', type: 'string', value: text('arg.name'), summary: text('opt.contactFirstName') },
    { name: 'last-name', type: 'string', value: text('arg.name'), summary: text('opt.contactLastName') },
    { name: 'company', type: 'string', value: text('arg.name'), summary: text('opt.company') },
    several('phone', text('arg.number'), text('opt.phone')),
    several('email', text('arg.address'), text('opt.email')),
  ];
  const reveal: OptionSpec[] = [
    { name: 'print', type: 'boolean', summary: text('opt.print') },
    { name: 'to-pipe', type: 'boolean', summary: text('opt.toPipe') },
  ];
  return {
    name: 'unidy',
    summary: text('help.title'),
    subcommands: [
      { name: 'login', summary: text('cmd.login'), run: login(CLI) },
      { name: 'logout', summary: text('cmd.logout'), run: logout(CLI) },
      { name: 'whoami', summary: text('cmd.whoami'), run: whoami(CLI) },
      {
        name: 'code',
        summary: text('cmd.code'),
        positionals: [{ name: text('arg.site'), required: true }],
        options: reveal,
      },
      {
        name: 'password',
        summary: text('cmd.password'),
        subcommands: [
          {
            name: 'get',
            summary: text('cmd.password.get'),
            positionals: [{ name: text('arg.name'), required: false }],
            options: reveal,
          },
        ],
      },
      {
        name: 'documents',
        summary: text('cmd.documents'),
        subcommands: [
          { name: 'list', summary: text('cmd.documents.list'), run: documentsList },
          { name: 'get', summary: text('cmd.documents.get'), positionals: [{ name: text('arg.document'), required: true }], run: documentsGet },
          {
            name: 'add',
            summary: text('cmd.documents.add'),
            positionals: [{ name: text('arg.file'), required: true }],
            options: [
              { name: 'name', type: 'string', value: text('arg.name'), summary: text('opt.documentName') },
              { name: 'kind', type: 'string', value: text('arg.kind'), summary: text('opt.kind') },
              yes,
            ],
            run: documentsAdd,
          },
        ],
      },
      {
        name: 'share',
        summary: text('cmd.share'),
        subcommands: [
          {
            name: 'document',
            summary: text('cmd.share.document'),
            positionals: [{ name: text('arg.document'), required: true }],
            options: [
              { name: 'with', type: 'string', value: text('arg.person'), summary: text('opt.with') },
              { name: 'message', type: 'string', value: text('arg.text'), summary: text('opt.message') },
              yes,
            ],
            run: shareDocument,
          },
          { name: 'list', summary: text('cmd.share.list'), run: shareList },
          { name: 'end', summary: text('cmd.share.end'), positionals: [{ name: text('arg.share'), required: true }], options: [yes], run: shareEnd },
        ],
      },
      {
        name: 'contacts',
        summary: text('cmd.contacts'),
        subcommands: [
          { name: 'list', summary: text('cmd.contacts.list'), positionals: [{ name: text('arg.name'), required: false }], run: contactsList },
          { name: 'add', summary: text('cmd.contacts.add'), options: [...contactFields, yes], run: contactsAdd },
          { name: 'update', summary: text('cmd.contacts.update'), positionals: [{ name: text('arg.contact'), required: true }], options: [...contactFields, yes], run: contactsUpdate },
        ],
      },
      {
        name: 'card',
        summary: text('cmd.card'),
        subcommands: [
          { name: 'list', summary: text('cmd.card.list'), run: cardList },
          { name: 'show', summary: text('cmd.card.show'), positionals: [{ name: text('arg.card'), required: true }], run: cardShow },
        ],
      },
      {
        name: 'details',
        summary: text('cmd.details'),
        subcommands: [
          { name: 'show', summary: text('cmd.details.show'), run: detailsShow },
          {
            name: 'update',
            summary: text('cmd.details.update'),
            options: [
              { name: 'first-name', type: 'string', value: text('arg.name'), summary: text('opt.firstName') },
              { name: 'middle-name', type: 'string', value: text('arg.name'), summary: text('opt.middleName') },
              { name: 'last-name', type: 'string', value: text('arg.name'), summary: text('opt.lastName') },
              { name: 'birth-date', type: 'string', value: text('arg.date'), summary: text('opt.birthDate') },
              several('add-phone', text('arg.number'), text('opt.addPhone')),
              several('remove-phone', text('arg.number'), text('opt.removePhone')),
              several('add-email', text('arg.address'), text('opt.addEmail')),
              several('remove-email', text('arg.address'), text('opt.removeEmail')),
              several('add-address', text('arg.text'), text('opt.addAddress')),
              { name: 'city', type: 'string', value: text('arg.text'), summary: text('opt.city') },
              { name: 'region', type: 'string', value: text('arg.text'), summary: text('opt.region') },
              { name: 'postal-code', type: 'string', value: text('arg.text'), summary: text('opt.postalCode') },
              { name: 'country', type: 'string', value: text('arg.text'), summary: text('opt.country') },
              several('remove-address', text('arg.text'), text('opt.removeAddress')),
              yes,
            ],
            run: detailsUpdate,
          },
        ],
      },
      {
        // `unidy mcp` alone serves the agent; it never takes --yes: an agent cannot confirm for you.
        name: 'mcp',
        summary: text('cmd.mcp'),
        run: mcp,
        subcommands: [
          { name: 'login', summary: text('cmd.mcp.login'), run: login(AGENT) },
          { name: 'logout', summary: text('cmd.mcp.logout'), run: logout(AGENT) },
        ],
      },
      {
        name: 'version',
        summary: text('cmd.version'),
        options: [{ name: 'check', type: 'boolean', summary: text('opt.check') }],
        run: version,
      },
      // `unidy help <command…>` is read as `unidy <command…> --help`.
      { name: 'help', summary: text('cmd.help') },
    ],
  };
}
