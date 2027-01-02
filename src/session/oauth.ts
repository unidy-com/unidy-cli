import type { Http } from '../http.ts';
import { proof } from './dpop.ts';
import type { Jwk, Keychain } from './keychain.ts';
import { ADDRESS, ISSUER, type Profile } from './profile.ts';

const TIMEOUT_MS = 20_000;
const DEVICE_GRANT = 'urn:ietf:params:oauth:grant-type:device_code';

export interface Signer {
  keychain: Keychain;
  key: string;
  jwk: Jwk;
}

// What a request to the API carries: JSON, or a file's bytes.
export type Body = { json: unknown } | { bytes: Uint8Array; contentType: string };

export interface Clock {
  now(): number;
  sleep(ms: number): Promise<void>;
}

// The device flow's start (RFC 8628): the code the person types, and how long and how often to ask.
export interface Started {
  deviceCode: string;
  userCode: string;
  verificationUri: string;
  expiresInSeconds: number;
  intervalSeconds: number;
}

export interface Tokens {
  accessToken: string;
  refreshToken: string;
  expiresInSeconds: number;
}

// What the sign-in service answered when it refused: `error` is OAuth's code.
export class OAuthError extends Error {
  constructor(
    readonly error: string,
    readonly status: number,
  ) {
    super(`oauth: ${error}`);
  }
}

// The sign-in service did not answer, or could not for the moment: asking again may work.
export class Unreachable extends Error {}

// It answered what this flow never takes: asking again would not change it.
export class Malformed extends Unreachable {}

// What the computer says of itself when it asks to sign in: shown on the page as reported by the
// computer, since anyone can type any name.
export interface Computer {
  name: string;
  platform: string;
  // The approval key's public half, where this computer approves changes itself.
  approvalKey?: Jwk;
  keyInHardware: boolean;
  // Whether this computer can ask for the person (Touch ID, or the password).
  presence: boolean;
}

export class OAuth {
  // The server's latest DPoP nonce, when it uses them.
  private nonce: string | undefined;

  constructor(
    private readonly http: Http,
    private readonly clock: Clock,
    private readonly profile: Profile,
  ) {}

  async start(signer: Signer, computer: Computer): Promise<Started> {
    const a = await this.post(signer, ADDRESS.device, {
      client_id: this.profile.clientId,
      scope: this.profile.scopes.join(' '),
      device_name: computer.name,
      device_platform: computer.platform,
      key_hardware: String(computer.keyInHardware),
      device_presence: String(computer.presence),
      ...(computer.approvalKey === undefined ? {} : { approval_key: JSON.stringify(computer.approvalKey) }),
    });
    const started = {
      deviceCode: a.device_code,
      userCode: a.user_code,
      // Never verification_uri_complete: the person types the code their own terminal shows.
      verificationUri: a.verification_uri,
      expiresInSeconds: a.expires_in,
      intervalSeconds: a.interval ?? 5,
    };
    if (
      typeof started.deviceCode !== 'string' ||
      typeof started.userCode !== 'string' ||
      typeof started.verificationUri !== 'string' ||
      typeof started.expiresInSeconds !== 'number' ||
      typeof started.intervalSeconds !== 'number' ||
      !started.verificationUri.startsWith(`${ISSUER}/`)
    ) {
      throw new Malformed();
    }
    return started as Started;
  }

  // Asks, at the pace the service sets, until the person allows or denies, or the code ends.
  async wait(signer: Signer, started: Started): Promise<Tokens> {
    const endsAt = this.clock.now() + started.expiresInSeconds * 1000;
    let interval = Math.max(started.intervalSeconds, 5);
    for (;;) {
      await this.clock.sleep(interval * 1000);
      if (this.clock.now() >= endsAt) throw new OAuthError('expired_token', 400);
      try {
        return tokens(await this.post(signer, ADDRESS.token, { grant_type: DEVICE_GRANT, device_code: started.deviceCode, client_id: this.profile.clientId }));
      } catch (error) {
        if (error instanceof OAuthError && error.error === 'authorization_pending') continue;
        if (error instanceof Malformed) throw error;
        if ((error instanceof OAuthError && error.error === 'slow_down') || error instanceof Unreachable) {
          interval += 5;
          continue;
        }
        throw error;
      }
    }
  }

  async refresh(signer: Signer, refreshToken: string): Promise<Tokens> {
    return tokens(await this.post(signer, ADDRESS.token, { grant_type: 'refresh_token', refresh_token: refreshToken, client_id: this.profile.clientId }));
  }

  // Ends the whole sign-in at Unidy (RFC 7009): every token it was ever given stops working.
  async revoke(signer: Signer, refreshToken: string): Promise<void> {
    await this.post(signer, ADDRESS.revocation, { token: refreshToken, token_type_hint: 'refresh_token', client_id: this.profile.clientId });
  }

  // A request Unidy's API answers only with the token and a proof made for this very request.
  async call(signer: Signer, accessToken: string, method: string, path: string, body?: Body): Promise<Response> {
    const sent = body === undefined ? {} : 'json' in body ? { body: JSON.stringify(body.json), contentType: 'application/json' } : { body: body.bytes, contentType: body.contentType };
    return this.send(signer, method, path, { accessToken, ...sent });
  }

  private async post(signer: Signer, path: string, form: Record<string, string>): Promise<Record<string, any>> {
    const response = await this.send(signer, 'POST', path, { body: new URLSearchParams(form).toString(), contentType: 'application/x-www-form-urlencoded' });
    const answer = await json(response);
    if (response.status >= 500) throw new Unreachable();
    if (!response.ok) throw new OAuthError(typeof answer?.error === 'string' ? answer.error : 'invalid_request', response.status);
    if (answer === undefined) {
      if (path === ADDRESS.revocation) return {};
      throw new Unreachable();
    }
    return answer;
  }

  private async send(signer: Signer, method: string, path: string, init: { accessToken?: string; body?: string | Uint8Array; contentType?: string }): Promise<Response> {
    const url = `${ISSUER}${path}`;
    const once = async (): Promise<Response> => {
      const dpop = await proof(signer.keychain, signer.key, signer.jwk, {
        method,
        url,
        nowMs: this.clock.now(),
        ...(init.accessToken === undefined ? {} : { accessToken: init.accessToken }),
        ...(this.nonce === undefined ? {} : { nonce: this.nonce }),
      });
      const headers: Record<string, string> = { accept: 'application/json', dpop };
      if (init.accessToken !== undefined) headers.authorization = `DPoP ${init.accessToken}`;
      if (init.contentType !== undefined) headers['content-type'] = init.contentType;
      try {
        return await this.http.request(method, url, { headers, timeoutMs: TIMEOUT_MS, ...(init.body === undefined ? {} : { body: init.body }) });
      } catch {
        throw new Unreachable();
      }
    };
    const first = await once();
    const asked = first.headers.get('dpop-nonce');
    if (asked === null || asked === this.nonce) return first;
    this.nonce = asked;
    // The service wants its nonce in the proof: the same request, once more, with it.
    const wantsNonce = (first.status === 400 || first.status === 401) && (first.headers.get('www-authenticate')?.includes('use_dpop_nonce') === true || (await json(first.clone()))?.error === 'use_dpop_nonce');
    return wantsNonce ? once() : first;
  }
}

function tokens(a: Record<string, any>): Tokens {
  // Only a token bound to this computer's key: never a bearer token, which works from anywhere.
  if (typeof a.token_type !== 'string' || a.token_type.toLowerCase() !== 'dpop') throw new Malformed();
  if (typeof a.access_token !== 'string' || typeof a.refresh_token !== 'string' || typeof a.expires_in !== 'number') throw new Malformed();
  return { accessToken: a.access_token, refreshToken: a.refresh_token, expiresInSeconds: a.expires_in };
}

async function json(response: Response): Promise<Record<string, any> | undefined> {
  try {
    const value: unknown = await response.json();
    return typeof value === 'object' && value !== null ? (value as Record<string, any>) : undefined;
  } catch {
    return undefined;
  }
}
