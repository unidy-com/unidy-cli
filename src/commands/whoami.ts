import { plain } from '../plain.ts';
import { ADDRESS, type Profile } from '../session/profile.ts';
import { Session } from '../session/session.ts';
import { text } from '../text.ts';
import { CommandError, type Context, type Result } from '../types.ts';

export interface Identity {
  name: string;
  unidyId: string;
  // The computer as Signed-in devices lists it, and where its key lives.
  computer: string;
  hardwareKey: boolean;
}

// Whose Unidy this computer is signed in to, as Unidy says it.
export async function identity(ctx: Context, profile: Profile): Promise<Identity> {
  const { helper } = await ctx.helper();
  const response = await new Session(helper, ctx.http, ctx.clock, profile, ctx.stateDir).request('GET', ADDRESS.session);
  const a = response.ok ? ((await response.json().catch(() => undefined)) as Record<string, unknown> | undefined) : undefined;
  if (a === undefined || typeof a.unidy_id !== 'string' || typeof a.name !== 'string') throw new CommandError(text('session.unreachable'));
  return { name: plain(a.name), unidyId: plain(a.unidy_id, 64), computer: plain(a.computer, 64), hardwareKey: a.key === 'hardware' };
}

export function whoami(profile: Profile): (ctx: Context) => Promise<Result> {
  return async (ctx) => {
    const who = await identity(ctx, profile);
    return {
      lines: [text('whoami.signedIn', { name: who.name, unidyId: who.unidyId }), who.hardwareKey ? text('whoami.hardware', { computer: who.computer }) : text('whoami.software', { computer: who.computer })],
      data: { unidy_id: who.unidyId, name: who.name, computer: who.computer, key: who.hardwareKey ? 'hardware' : 'software' },
    };
  };
}
