import { describe, expect, it } from 'vitest';
import { commandTree } from '../src/commands.ts';
import { EXIT_FAILED, EXIT_OK, EXIT_USAGE, run } from '../src/main.ts';
import { capture } from './deps.ts';

describe('unidy', () => {
  it('lists every command when run alone', async () => {
    const c = capture();
    expect(await run([], c.deps)).toBe(EXIT_OK);
    const names = (commandTree().subcommands ?? []).map((s) => s.name);
    expect(names).toEqual(['login', 'logout', 'whoami', 'code', 'password', 'documents', 'share', 'contacts', 'card', 'details', 'mcp', 'version', 'help']);
    for (const name of names) expect(c.out.some((l) => l.startsWith(`  ${name} `))).toBe(true);
  });

  it('reads `help <command>` as `<command> --help`', async () => {
    const a = capture();
    const b = capture();
    expect(await run(['help', 'share', 'document'], a.deps)).toBe(EXIT_OK);
    expect(await run(['share', 'document', '--help'], b.deps)).toBe(EXIT_OK);
    expect(a.out).toEqual(b.out);
    expect(a.out).toContain('Usage: unidy share document <document> [options]');
  });

  it('shows the commands of a group given without one', async () => {
    const c = capture();
    expect(await run(['documents'], c.deps)).toBe(EXIT_OK);
    expect(c.out).toContain('Usage: unidy documents <command> [options]');
    expect(c.out.some((l) => l.startsWith('  list '))).toBe(true);
  });

  it('answers help as JSON with --json', async () => {
    const c = capture();
    expect(await run(['code', '--help', '--json'], c.deps)).toBe(EXIT_OK);
    const help = JSON.parse(c.out.join('\n')) as { usage: string; options: { name: string }[] };
    expect(help.usage).toBe('unidy code <site> [options]');
    expect(help.options.map((o) => o.name)).toContain('--print');
  });

  it('says a command not built yet comes later', async () => {
    const c = capture();
    expect(await run(['documents', 'list'], c.deps)).toBe(EXIT_FAILED);
    expect(c.err).toEqual(['`unidy documents list` comes in a later version of unidy.']);
  });
});

describe('usage', () => {
  const cases: [string[], string][] = [
    [['nothing'], '`unidy nothing` is not a command of unidy. Run `unidy help` to see every command.'],
    [['documents', 'lost'], '`unidy documents lost` is not a command of unidy. Run `unidy help` to see every command.'],
    [['documents', 'list', '--all'], '`unidy documents list` has no option --all. Run `unidy documents list --help` to see its options.'],
    [['share', 'document', 'lease', '--with'], '--with needs a value: Who receives it: their Unidy ID or email address.'],
    [['documents', 'list', '--json=yes'], '--json takes no value.'],
    [['documents', 'get'], '`unidy documents get` needs <document>. Run `unidy documents get --help` to see how to use it.'],
    [['code', 'github', 'gitlab'], '`unidy code` takes only <site>. Run `unidy code --help` to see how to use it.'],
    [['whoami', 'alex'], '`unidy whoami` runs as it is, with no arguments after it.'],
  ];
  it.each(cases)('refuses %j', async (argv, message) => {
    const c = capture();
    expect(await run(argv, c.deps)).toBe(EXIT_USAGE);
    expect(c.err).toEqual([message]);
    expect(c.out).toEqual([]);
  });

  it('reports a usage error as JSON with --json', async () => {
    const c = capture();
    expect(await run(['nothing', '--json'], c.deps)).toBe(EXIT_USAGE);
    expect(JSON.parse(c.err[0] as string)).toEqual({
      error: { kind: 'usage', message: '`unidy nothing` is not a command of unidy. Run `unidy help` to see every command.' },
    });
  });

  it('takes the shared options before the command too', async () => {
    const c = capture();
    expect(await run(['--json', 'version'], c.deps)).toBe(EXIT_OK);
    expect(JSON.parse(c.out.join('\n'))).toHaveProperty('version');
  });
});

describe('root', () => {
  it('refuses to run as root', async () => {
    const c = capture({ uid: 0 });
    expect(await run(['version'], c.deps)).toBe(EXIT_FAILED);
    expect(c.err).toEqual([
      'Run unidy as your own user: your keychain and your sign-in belong to you. To run it as root anyway, add --allow-root.',
    ]);
    expect(c.out).toEqual([]);
  });

  it('refuses root even for help', async () => {
    const c = capture({ uid: 0 });
    expect(await run(['--help'], c.deps)).toBe(EXIT_FAILED);
  });

  it('runs as root with --allow-root', async () => {
    const c = capture({ uid: 0 });
    expect(await run(['version', '--allow-root'], c.deps)).toBe(EXIT_OK);
  });

  it('runs where there are no user ids', async () => {
    const c = capture({ uid: undefined });
    expect(await run(['version'], c.deps)).toBe(EXIT_OK);
  });
});
