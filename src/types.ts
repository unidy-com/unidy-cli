import type { Http } from './http.ts';

export interface Io {
  out(line: string): void;
  err(line: string): void;
}

// Everything a command depends on, passed in so tests give their own.
export interface Deps {
  io: Io;
  fetch: typeof fetch;
  // undefined on Windows, where Node has no user ids.
  getuid: (() => number) | undefined;
}

export interface OptionSpec {
  name: string;
  type: 'boolean' | 'string';
  summary: string;
  short?: string;
  // How help names a string option's value, as in --with <person>.
  value?: string;
}

export interface PositionalSpec {
  name: string;
  required: boolean;
}

export interface Input {
  values: Readonly<Record<string, string | boolean | undefined>>;
  positionals: readonly string[];
}

export interface Context {
  http: Http;
  json: boolean;
}

// What a command answers: lines for a person, data for --json.
export interface Result {
  lines: readonly string[];
  data: unknown;
}

export interface Command {
  name: string;
  summary: string;
  options?: readonly OptionSpec[];
  positionals?: readonly PositionalSpec[];
  subcommands?: readonly Command[];
  run?: (ctx: Context, input: Input) => Promise<Result>;
}

export class UsageError extends Error {}

export class CommandError extends Error {}
