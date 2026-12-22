import { commandTree } from './commands.ts';
import { help } from './help.ts';
import { createHttp } from './http.ts';
import { parse } from './parse.ts';
import { setLanguage, text } from './text.ts';
import { checkAccount } from './helper/index.ts';
import type { Channel } from './helper/client.ts';
import { Helper, type Hello } from './helper/helper.ts';
import { Refused } from './core/core.ts';
import { plain } from './plain.ts';
import { CommandError, UsageError, type Command, type Context, type Deps, type Result } from './types.ts';

export const EXIT_OK = 0;
export const EXIT_FAILED = 1;
export const EXIT_USAGE = 2;

// Runs one command and answers its exit status. Errors go to the error output, as JSON with --json.
export async function run(argv: readonly string[], deps: Deps): Promise<number> {
  const json = argv.includes('--json');
  setLanguage(deps.locale);
  let opened: Promise<{ helper: Helper; hello: Hello; channel: Channel }> | undefined;
  try {
    const args = argv[0] === 'help' ? [...argv.slice(1), '--help'] : argv;
    const { path, input } = parse(commandTree(), args);
    if (deps.getuid?.() === 0 && input.values['allow-root'] !== true) throw new CommandError(text('root.refused'));
    const command = path[path.length - 1] as Command;
    const ctx: Context = {
      http: createHttp(deps.fetch, deps.io, input.values.debug === true),
      json,
      helper: () => (opened ??= open(deps, input.values['allow-root'] === true)),
      say: (result) => print(deps, json, result),
      prompt: deps.prompt,
      clock: { now: deps.now, sleep: deps.sleep },
      computerName: deps.hostname(),
      stateDir: deps.stateDir,
      cwd: deps.cwd,
      stdin: deps.stdin,
      write: (line) => deps.io.out(line),
    };
    let result: Result;
    if (input.values.help === true || (command.run === undefined && command.subcommands !== undefined)) {
      result = help(path);
    } else if (command.run === undefined) {
      throw new CommandError(text('command.coming', { command: path.map((c) => c.name).join(' ') }));
    } else {
      result = await command.run(ctx, input);
    }
    print(deps, json, result);
    return EXIT_OK;
  } catch (error) {
    const usage = error instanceof UsageError;
    const message =
      usage || error instanceof CommandError ? error.message : error instanceof Refused ? refusal(error) : text('error.unexpected', { message: messageOf(error) });
    deps.io.err(json ? JSON.stringify({ error: { kind: usage ? 'usage' : 'failed', message } }) : message);
    return usage ? EXIT_USAGE : EXIT_FAILED;
  } finally {
    await opened?.then(({ helper }) => helper.close()).catch(() => undefined);
  }
}

// The helper, once it has said who runs it: a service account never, an administrator only when told.
async function open(deps: Deps, allowRoot: boolean): Promise<{ helper: Helper; hello: Hello; channel: Channel }> {
  const channel = deps.openHelper();
  const helper = new Helper(channel);
  try {
    const hello = await helper.hello();
    checkAccount(hello, allowRoot);
    return { helper, hello, channel };
  } catch (error) {
    helper.close();
    throw error;
  }
}

// What Unidy answered when it said no, for the person.
function refusal(error: Refused): string {
  switch (error.reason) {
    case 'pin':
      return text('api.pin');
    case 'places':
      return text('api.places');
    case 'not_allowed':
      return text('api.notAllowed');
    case 'busy':
      return text('api.busy');
    case 'invalid':
      return error.detail === undefined ? text('api.invalid') : plain(error.detail, 300);
    case 'failed':
      return text('api.failed');
  }
}

function print(deps: Deps, json: boolean, result: Result): void {
  if (result.data === undefined && result.lines.length === 0) return;
  if (json) deps.io.out(JSON.stringify(result.data, null, 2));
  else for (const line of result.lines) deps.io.out(line);
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
