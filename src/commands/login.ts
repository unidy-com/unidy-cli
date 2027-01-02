import { randomBytes } from 'node:crypto';
import { plain } from '../plain.ts';
import type { Keychain } from '../session/keychain.ts';
import { Malformed, OAuth, OAuthError, Unreachable, type Tokens } from '../session/oauth.ts';
import type { Profile } from '../session/profile.ts';
import { exclusively, signer } from '../session/session.ts';
import { approvalName, forget, load, save, type Kept } from '../session/store.ts';
import { text } from '../text.ts';
import { CommandError, type Context, type Result } from '../types.ts';
import { identity } from './whoami.ts';

// Signs in with the device flow (RFC 8628): the terminal shows a code, and the person types it on
// id.unidy.com after signing in there with their second step. The link never carries the code.
// The tokens are bound to a key made now, which never leaves this computer, and kept only in its
// keychain.
export function login(profile: Profile): (ctx: Context) => Promise<Result> {
  return async (ctx) => {
    const { helper, hello } = await ctx.helper();
    if (profile.prefix !== '') await helper.restrict(profile.prefix);
    if (!hello.keychain) throw new CommandError(text('login.noKeychain'));
    // A computer with no chip to lock the key away (Linux, a Windows PC without a TPM) keeps it in
    // software, where a program running as the person could copy it: the person says yes to that
    // first, before anything is made. (A Mac's is open only to unidy's signed helper.)
    const asksFirst = hello.platform !== 'darwin' && !hello.hardwareKeys;
    if (asksFirst) await agreeToSoftwareKey(ctx);

    const oauth = new OAuth(ctx.http, ctx.clock, profile);
    const keyName = `${profile.prefix}key.${randomBytes(6).toString('hex')}`;
    const key = await helper.createKey(keyName, { presence: false });
    const mine = signer(helper, { key: keyName, jwk: key.jwk });
    let tokens: Tokens;
    try {
      // A chip that would not make the key leaves a software key too: the same yes.
      if (hello.platform !== 'darwin' && !key.hardware && !asksFirst) await agreeToSoftwareKey(ctx);
      const approvalKey = hello.approvals ? (await helper.approvalKey(approvalName(profile))).jwk : undefined;
      const started = await oauth.start(mine, {
        name: plain(ctx.computerName, 64).trim() || hello.platform,
        platform: hello.platform,
        keyInHardware: key.hardware,
        presence: hello.presence,
        ...(approvalKey === undefined ? {} : { approvalKey }),
      });
      const code = userCode(started.userCode);
      const uri = plain(started.verificationUri);
      ctx.say({
        lines: [
          text('login.open', { uri }),
          text('login.code', { code }),
          text('login.only'),
          text('login.waiting', { minutes: Math.max(1, Math.floor(started.expiresInSeconds / 60)) }),
        ],
        data: { verification_uri: uri, user_code: code, expires_in: started.expiresInSeconds },
      });
      tokens = await oauth.wait(mine, started);
    } catch (error) {
      await helper.deleteKey(keyName);
      // With no sign-in kept, nothing of this one stays: its approval key goes too.
      if ((await load(helper, profile)) === undefined) await helper.deleteApprovalKey(approvalName(profile));
      if (error instanceof Unreachable) throw new CommandError(text('login.unreachable'));
      if (error instanceof OAuthError && error.error === 'access_denied') throw new CommandError(text('login.denied'));
      if (error instanceof OAuthError && error.error === 'expired_token') throw new CommandError(text('login.expired'));
      // While waiting, slow_down only asks for a slower pace: here it refused to start.
      if (error instanceof OAuthError && error.error === 'slow_down') throw new CommandError(text('login.tooMany'));
      if (error instanceof OAuthError) throw new CommandError(text('login.refused', { error: plain(error.error, 40) }));
      throw error;
    }

    const kept: Kept = {
      key: keyName,
      jwk: key.jwk,
      hardware: key.hardware,
      refreshToken: tokens.refreshToken,
      accessToken: tokens.accessToken,
      accessExpiresAtMs: ctx.clock.now() + tokens.expiresInSeconds * 1000,
    };
    // Signing in again renews it: the earlier session is ended, and its key removed. No other
    // unidy renews or signs out meanwhile.
    // Whether the earlier one was ended; undefined when there was none.
    let saved = false;
    const earlierEnded = await exclusively(ctx.stateDir, profile, ctx.clock, async () => {
      const previous = await load(helper, profile);
      await save(helper, profile, kept);
      saved = true;
      if (previous === undefined) return undefined;
      const ended = await oauth.revoke(signer(helper, previous), previous.refreshToken).then(
        () => true,
        () => false,
      );
      await helper.deleteKey(previous.key);
      return ended;
    }).catch(async (error: unknown) => {
      throw saved ? error : await notKept(helper, profile, oauth, kept);
    });

    const who = await identity(ctx, profile).catch(() => undefined);
    const agents = profile.prefix !== '';
    const done =
      who === undefined
        ? agents ? text('login.agentsDoneUnnamed') : text('login.doneUnnamed')
        : agents ? text('login.agentsDone', { name: who.name, unidyId: who.unidyId }) : text('login.done', { name: who.name, unidyId: who.unidyId });
    return {
      lines: [done, agents ? text('login.agentsStay') : text('login.stays'), ...(earlierEnded === false ? [text('login.earlierStays')] : [])],
      data: { signed_in: true, unidy_id: who?.unidyId ?? null, name: who?.name ?? null, key: key.hardware ? 'hardware' : 'software', earlier_ended: earlierEnded ?? null },
    };
  };
}

// The person allowed a sign-in this computer could not keep: it is ended at Unidy and its key
// removed, each tried whatever became of the other, and the person is told what was done. An
// earlier sign-in still kept here stays as it was.
async function notKept(helper: Keychain, profile: Profile, oauth: OAuth, kept: Kept): Promise<CommandError> {
  const done = (work: Promise<void>): Promise<boolean> => work.then(() => true, () => false);
  const ended = await done(oauth.revoke(signer(helper, kept), kept.refreshToken));
  const removed = await done(helper.deleteKey(kept.key));
  await done(
    load(helper, profile).then(async (here) => {
      // A keychain can fail after writing: what it holds of this sign-in goes too.
      if (here === undefined || here.key === kept.key) await forget(helper, profile, undefined);
    }),
  );
  return new CommandError(
    [text('login.notKept'), ended ? text('login.newEnded') : text('login.newStays'), removed ? text('login.keyRemoved') : text('login.keyStays')].join(' '),
  );
}

async function agreeToSoftwareKey(ctx: Context): Promise<void> {
  if (ctx.prompt === undefined) throw new CommandError(text('login.softwareNeedsTerminal'));
  // The whole word, in the person's language, with or without its accent: a key pressed by habit
  // is not a yes.
  const word = (value: string): string => value.trim().toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');
  if (word(await ctx.prompt(text('login.softwareAsk'))) !== word(text('answer.yes'))) throw new CommandError(text('login.softwareDeclined'));
}

// The code as the page expects it typed, XXXX-XXXX; anything else is not a code to show.
function userCode(code: string): string {
  const letters = code.replace(/-/g, '');
  if (!/^[A-Z0-9]{8}$/.test(letters)) throw new Malformed();
  return `${letters.slice(0, 4)}-${letters.slice(4)}`;
}
