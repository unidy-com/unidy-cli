import { parseArgs } from 'node:util';
import { globalOptions } from './commands.ts';
import { text } from './text.ts';
import { UsageError, type Command, type Input, type OptionSpec } from './types.ts';

export interface Parsed {
  path: readonly Command[];
  input: Input;
}

// Finds the command named by the leading words, then reads its options and arguments strictly:
// an unknown option, a missing value or an extra argument is refused, never guessed.
export function parse(tree: Command, argv: readonly string[]): Parsed {
  const globals = globalOptions();
  const path: Command[] = [tree];
  const rest: string[] = [];
  let walking = true;
  for (const arg of argv) {
    const current = path[path.length - 1] as Command;
    const next = walking && !arg.startsWith('-') ? current.subcommands?.find((c) => c.name === arg) : undefined;
    if (next !== undefined) {
      path.push(next);
      continue;
    }
    if (!(arg.startsWith('-') && isGlobal(globals, arg))) walking = false;
    rest.push(arg);
  }
  const command = path[path.length - 1] as Command;
  const label = path.map((c) => c.name).join(' ');
  const specs = [...globals, ...(command.options ?? [])];
  const { values, positionals, tokens } = parseArgs({
    args: rest,
    options: Object.fromEntries(
      specs.map((s) => [s.name, { type: s.type, ...(s.short === undefined ? {} : { short: s.short }), ...(s.multiple === true ? { multiple: true } : {}) }]),
    ),
    strict: false,
    allowPositionals: true,
    tokens: true,
  });
  for (const token of tokens) {
    if (token.kind !== 'option') continue;
    const spec = specs.find((s) => s.name === token.name);
    if (spec === undefined) throw new UsageError(text('usage.unknownOption', { command: label, option: token.rawName }));
    if (spec.type === 'string' && token.value === undefined) {
      throw new UsageError(text('usage.missingValue', { option: token.rawName, summary: spec.summary }));
    }
    if (spec.type === 'boolean' && token.value !== undefined) throw new UsageError(text('usage.flagValue', { option: token.rawName }));
  }
  if (values.help !== true) checkPositionals(command, label, positionals);
  return { path, input: { values, positionals } };
}

function checkPositionals(command: Command, label: string, positionals: readonly string[]): void {
  const specs = command.positionals ?? [];
  if (positionals.length > specs.length) {
    if (specs.length === 0 && command.subcommands !== undefined) {
      throw new UsageError(text('usage.unknownCommand', { name: `${label} ${positionals[0]}` }));
    }
    if (specs.length === 0) throw new UsageError(text('usage.noArguments', { command: label }));
    const names = specs.map((s) => (s.required ? `<${s.name}>` : `[${s.name}]`)).join(' ');
    throw new UsageError(text('usage.onlyArguments', { command: label, arguments: names }));
  }
  const missing = specs.find((s, i) => s.required && positionals[i] === undefined);
  if (missing !== undefined) throw new UsageError(text('usage.missingArgument', { command: label, name: missing.name }));
}

function isGlobal(globals: readonly OptionSpec[], arg: string): boolean {
  return globals.some((g) => arg === `--${g.name}` || (g.short !== undefined && arg === `-${g.short}`));
}
