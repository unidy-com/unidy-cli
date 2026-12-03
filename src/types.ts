import type { Readable } from 'node:stream';
import type { Channel } from './helper/client.ts';
import type { Helper, Hello } from './helper/helper.ts';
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
  // Starts this computer's checked helper.
  openHelper: () => Channel;
  // What unidy mcp reads its agent's messages from.
  stdin: Readable;
  // The folder the person runs unidy in: where a copy is saved, and what a file's path starts from.
  cwd: string;
  // Asks the person a question on the terminal; undefined when there is no terminal to ask on.
  prompt: ((question: string) => Promise<string>) | undefined;
  now: () => number;
  sleep: (ms: number) => Promise<void>;
  // The computer's name, as Signed-in devices will show it.
  hostname: () => string;
  // Where unidy keeps what is not secret: its lock while a session is renewed.
  stateDir: string;
  // The person's language, as the system reports it.
  locale: string;
}

export interface OptionSpec {
  name: string;
  type: 'boolean' | 'string';
  summary: string;
  short?: string;
  // How help names a string option's value, as in --with <person>.
  value?: string;
  // The option may be given several times, each with a value.
  multiple?: boolean;
}

export interface PositionalSpec {
  name: string;
  required: boolean;
}

export interface Input {
  values: Readonly<Record<string, string | boolean | readonly (string | boolean)[] | undefined>>;
  positionals: readonly string[];
}

export interface Context {
  http: Http;
  json: boolean;
  // The helper, started once, after checking who runs unidy; and what this computer offers.
  helper(): Promise<{ helper: Helper; hello: Hello; channel: Channel }>;
  // Says something before the command ends, while the person has something to do.
  say(result: Result): void;
  prompt: Deps['prompt'];
  clock: { now(): number; sleep(ms: number): Promise<void> };
  computerName: string;
  stateDir: string;
  cwd: string;
  stdin: Readable;
  // Writes one line to the output, as unidy mcp's messages go.
  write(line: string): void;
}

// What a command answers: lines for a person, data for --json (undefined when it already said all).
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
