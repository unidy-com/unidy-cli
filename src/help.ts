import { globalOptions } from './commands.ts';
import { text } from './text.ts';
import type { Command, OptionSpec, Result } from './types.ts';

export function help(path: readonly Command[]): Result {
  const command = path[path.length - 1] as Command;
  const options = [...(command.options ?? []), ...globalOptions()];
  const usage = usageOf(path);
  const commands = (command.subcommands ?? []).map((c) => ({ name: c.name, summary: c.summary }));
  const lines = [command.summary, '', text('help.usage', { usage })];
  if (commands.length > 0) lines.push('', text('help.commands'), ...table(commands.map((c) => [c.name, c.summary])));
  lines.push('', text('help.options'), ...table(options.map((o) => [flags(o), o.summary])));
  if (path.length === 1) lines.push('', text('help.more'));
  return {
    lines,
    data: { usage, commands, options: options.map((o) => ({ name: `--${o.name}`, type: o.type, summary: o.summary })) },
  };
}

function usageOf(path: readonly Command[]): string {
  const command = path[path.length - 1] as Command;
  const words = path.map((c) => c.name);
  if (command.subcommands !== undefined) words.push(`<${text('word.command')}>`);
  for (const p of command.positionals ?? []) words.push(p.required ? `<${p.name}>` : `[${p.name}]`);
  words.push(`[${text('word.options')}]`);
  return words.join(' ');
}

function flags(option: OptionSpec): string {
  const long = option.type === 'string' ? `--${option.name} <${option.value ?? option.name}>` : `--${option.name}`;
  return option.short === undefined ? long : `-${option.short}, ${long}`;
}

function table(rows: readonly (readonly [string, string])[]): string[] {
  const width = Math.max(...rows.map(([left]) => left.length));
  return rows.map(([left, right]) => `  ${left.padEnd(width)}  ${right}`);
}
