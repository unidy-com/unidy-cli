import { join } from 'node:path';
import { withLock } from './lock.ts';
import type { Http } from '../http.ts';
import { text } from '../text.ts';
import { CommandError } from '../types.ts';
import { OAuth, OAuthError, Unreachable, type Body, type Clock, type Signer } from './oauth.ts';
import type { Keychain } from './keychain.ts';
import type { Profile } from './profile.ts';
import { forget, load, save, type Kept } from './store.ts';

// An access token this close to its end is renewed first.
const MARGIN_MS = 30_000;

// There is no sign-in on this computer, or Unidy ended it: the person signs in again.
export class SignedOut extends CommandError {}

// One unidy at a time changes the kept sign-in: a renewal, a new sign-in, a sign-out.
export function exclusively<T>(stateDir: string, profile: Profile, clock: Clock, run: () => Promise<T>): Promise<T> {
  return withLock(join(stateDir, `${profile.prefix}renew.lock`), clock.sleep, clock.now, run);
}

export function loginCommand(profile: Profile): string {
  return profile.prefix === '' ? 'unidy login' : 'unidy mcp login';
}

// The sign-in kept on this computer, as the commands use it: each request carries the access
// token and a proof by the computer's key, and the token is renewed when it nears its end.
export class Session {
  private readonly oauth: OAuth;

  constructor(
    private readonly keychain: Keychain,
    http: Http,
    private readonly clock: Clock,
    private readonly profile: Profile,
    private readonly stateDir: string,
  ) {
    this.oauth = new OAuth(http, clock, profile);
  }

  // Answers Unidy's response. Not signed in, or a sign-in Unidy ended, says how to sign in.
  request(method: string, path: string, json?: unknown): Promise<Response> {
    return this.ask(method, path, json === undefined ? undefined : { json });
  }

  // The same, sending a file's bytes.
  upload(method: string, path: string, bytes: Uint8Array, contentType: string): Promise<Response> {
    return this.ask(method, path, { bytes, contentType });
  }

  private async ask(method: string, path: string, body: Body | undefined): Promise<Response> {
    const kept = await load(this.keychain, this.profile);
    if (kept === undefined) throw new SignedOut(text('session.none', { command: loginCommand(this.profile) }));
    try {
      let current = this.fresh(kept) ? kept : await this.renew(kept.refreshToken);
      let response = await this.send(current, method, path, body);
      if (response.status === 401) {
        // The token ended early (the session was renewed elsewhere, or ended): once more, renewed.
        current = await this.renew(current.refreshToken);
        response = await this.send(current, method, path, body);
        // A token renewed this moment and still refused is not an ended sign-in: it stays kept.
        if (response.status === 401) throw new CommandError(text('session.refused', { command: loginCommand(this.profile) }));
      }
      return response;
    } catch (error) {
      if (error instanceof Unreachable) throw new CommandError(text('session.unreachable'));
      throw error;
    }
  }

  private fresh(kept: Kept): boolean {
    return kept.accessToken !== undefined && kept.accessExpiresAtMs !== undefined && kept.accessExpiresAtMs - this.clock.now() > MARGIN_MS;
  }

  private send(kept: Kept, method: string, path: string, body: Body | undefined): Promise<Response> {
    return this.oauth.call(signer(this.keychain, kept), kept.accessToken as string, method, path, body);
  }

  // One unidy at a time: a refresh token works once, and Unidy ends a session whose used token
  // comes back.
  private renew(used: string): Promise<Kept> {
    return exclusively(this.stateDir, this.profile, this.clock, async () => {
      const kept = await load(this.keychain, this.profile);
      if (kept === undefined) throw new SignedOut(text('session.none', { command: loginCommand(this.profile) }));
      // Another unidy renewed it meanwhile.
      if (kept.refreshToken !== used && this.fresh(kept)) return kept;
      try {
        const tokens = await this.oauth.refresh(signer(this.keychain, kept), kept.refreshToken);
        const renewed: Kept = {
          ...kept,
          refreshToken: tokens.refreshToken,
          accessToken: tokens.accessToken,
          accessExpiresAtMs: this.clock.now() + tokens.expiresInSeconds * 1000,
        };
        await save(this.keychain, this.profile, renewed);
        return renewed;
      } catch (error) {
        // Only Unidy saying the grant is over ends it here; a busy or failing service does not.
        if (error instanceof OAuthError && error.error === 'invalid_grant') throw await this.ended(kept);
        if (error instanceof OAuthError) throw new Unreachable();
        throw error;
      }
    });
  }

  // Unidy ended this sign-in (from Signed-in devices, its time, or a token used twice): nothing of
  // it stays here.
  private async ended(kept: Kept): Promise<SignedOut> {
    await forget(this.keychain, this.profile, kept);
    return new SignedOut(text('session.ended', { command: loginCommand(this.profile) }));
  }
}

export function signer(keychain: Keychain, kept: Pick<Kept, 'key' | 'jwk'>): Signer {
  return { keychain, key: kept.key, jwk: kept.jwk };
}
