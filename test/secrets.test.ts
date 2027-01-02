import { describe, expect, it } from 'vitest';
import { commandTree, globalOptions } from '../src/commands.ts';
import type { Command } from '../src/types.ts';
import { sources } from './source.ts';

function walk(command: Command, path: string[] = []): { path: string; command: Command }[] {
  const here = [...path, command.name];
  return [{ path: here.join(' '), command }, ...(command.subcommands ?? []).flatMap((c) => walk(c, here))];
}

// Each option that takes a value, and why it is never a secret.
const VALUE_OPTIONS: Record<string, string> = {
  'unidy share document --with': 'who receives the document: an email address',
  'unidy share document --message': 'a message for who receives it',
  'unidy documents add --name': "the document's name",
  'unidy documents add --kind': 'what the document is',
  'unidy contacts add --first-name': "a contact's name",
  'unidy contacts add --last-name': "a contact's name",
  'unidy contacts add --company': 'where a contact works',
  'unidy contacts add --phone': "a contact's phone number",
  'unidy contacts add --email': "a contact's email address",
  'unidy contacts update --first-name': "a contact's name",
  'unidy contacts update --last-name': "a contact's name",
  'unidy contacts update --company': 'where a contact works',
  'unidy contacts update --phone': "a contact's phone number",
  'unidy contacts update --email': "a contact's email address",
  'unidy details update --first-name': "the person's name",
  'unidy details update --middle-name': "the person's name",
  'unidy details update --last-name': "the person's name",
  'unidy details update --birth-date': "the person's birth date",
  'unidy details update --add-phone': 'a phone number of theirs',
  'unidy details update --remove-phone': 'a phone number of theirs',
  'unidy details update --add-email': 'an email address of theirs',
  'unidy details update --remove-email': 'an email address of theirs',
  'unidy details update --add-address': 'an address of theirs',
  'unidy details update --city': 'an address of theirs',
  'unidy details update --region': 'an address of theirs',
  'unidy details update --postal-code': 'an address of theirs',
  'unidy details update --country': 'an address of theirs',
  'unidy details update --remove-address': 'an address of theirs',
};

describe('nothing secret in arguments, the environment or the history', () => {
  it('takes a value only in options known not to be secrets', () => {
    const found = walk(commandTree()).flatMap(({ path, command }) =>
      [...globalOptions(), ...(command.options ?? [])].filter((o) => o.type === 'string').map((o) => `${path} --${o.name}`),
    );
    expect(found.sort()).toEqual(Object.keys(VALUE_OPTIONS).sort());
  });

  it('never reads the environment, but to hand the helper where the session is', () => {
    for (const { path, code } of sources()) {
      const reads = [...code.matchAll(/.*(?:process\.env|\benv\[).*/g)].map((m) => m[0].trim());
      if (path !== 'helper/client.ts') expect(reads, path).toEqual([]);
      else expect(reads).toEqual([expect.stringContaining('env: Record<string, string> = helperEnvironment(process.platform, process.env)')]);
    }
  });

  it('reads its arguments only at the entry point', () => {
    for (const { path, code } of sources()) if (path !== 'cli.ts') expect(code, path).not.toMatch(/process\.argv/);
  });

  it('has no --yes for an AI agent: it cannot confirm for you', () => {
    const mcp = commandTree().subcommands?.find((c) => c.name === 'mcp') as Command;
    for (const { path, command } of walk(mcp)) expect((command.options ?? []).map((o) => o.name), path).not.toContain('yes');
  });

  it('offers --yes only on commands that change something', () => {
    const withYes = walk(commandTree())
      .filter(({ command }) => (command.options ?? []).some((o) => o.name === 'yes'))
      .map(({ path }) => path);
    expect(withYes).toEqual([
      'unidy documents add',
      'unidy share document',
      'unidy share end',
      'unidy contacts add',
      'unidy contacts update',
      'unidy details update',
    ]);
  });
});
