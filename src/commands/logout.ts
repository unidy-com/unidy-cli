import { OAuth } from '../session/oauth.ts';
import type { Profile } from '../session/profile.ts';
import { signer } from '../session/session.ts';
import { forget, load } from '../session/store.ts';
import { text } from '../text.ts';
import { CommandError, type Context, type Result } from '../types.ts';
import { approvalName } from './login.ts';

// Ends the session at Unidy, then removes it, its key and its approval key from this computer.
// It answers that you are signed out only once Unidy ended it; otherwise it says that only this
// computer forgot it.
export function logout(profile: Profile): (ctx: Context) => Promise<Result> {
  return async (ctx) => {
    const { helper } = await ctx.helper();
    if (profile.prefix !== '') await helper.restrict(profile.prefix);
    const kept = await load(helper, profile);
    if (kept === undefined) {
      await helper.deleteApprovalKey(approvalName(profile));
      return { lines: [text('logout.none')], data: { signed_in: false } };
    }
    let ended = true;
    try {
      await new OAuth(ctx.http, ctx.clock, profile).revoke(signer(helper, kept), kept.refreshToken);
    } catch {
      ended = false;
    }
    await forget(helper, profile, kept);
    await helper.deleteApprovalKey(approvalName(profile));
    if (!ended) throw new CommandError(text('logout.localOnly'));
    return { lines: [profile.prefix === '' ? text('logout.done') : text('logout.agentsDone')], data: { signed_in: false } };
  };
}
