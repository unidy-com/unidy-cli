import { inUnidyApprover, keyApprover, type Approver } from './core/approve.ts';
import { Declined, type Change, type Committed, type Core } from './core/core.ts';
import { HelperError } from './helper/client.ts';
import { plain } from './plain.ts';
import { CLI } from './session/profile.ts';
import { approvalName } from './session/store.ts';
import { text } from './text.ts';
import { CommandError, type Context, type Input } from './types.ts';

// Makes a change the way every command does (FUNCTIONAL §104.3): Unidy prepares it and says it in
// its own words; the terminal asks, which --yes skips; then the computer's own dialog shows those
// words and the approval key signs them, or the Unidy app asks, which nothing skips.
export async function makeChange(ctx: Context, input: Input, core: Core, change: Change, file?: Buffer): Promise<Committed> {
  const { hello, channel } = await ctx.helper();
  const prepared = await core.prepare(change);
  const statement = plain(prepared.statement, 300);

  if (input.values.yes !== true) {
    if (ctx.prompt === undefined) throw new CommandError(text('change.needsYes'));
    const answer = word(await ctx.prompt(`${statement} ${text('change.ask')} `));
    if (answer !== word(text('answer.y')) && answer !== word(text('answer.yes'))) throw new CommandError(text('change.notMade'));
  }

  const approver: Approver = hello.approvals
    ? keyApprover(channel, approvalName(CLI))
    : {
        approve: (p) => {
          ctx.say({ lines: [statement, text('change.inUnidy')], data: { waiting_for: 'unidy_app', statement } });
          return inUnidyApprover.approve(p);
        },
      };
  try {
    const approval = await approver.approve(prepared);
    if (approval === undefined) throw new Declined();
    return await core.commit(prepared.id, approval, file);
  } catch (error) {
    if (error instanceof Declined) throw new CommandError(text('change.declined'));
    if (error instanceof HelperError && error.code === 'untrusted') throw new CommandError(text('change.untrusted'));
    if (error instanceof HelperError && error.code === 'not_found') throw new CommandError(text('change.noKey'));
    throw error;
  }
}

function word(value: string): string {
  return value.trim().toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');
}
