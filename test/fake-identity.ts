import { createHash, createPublicKey, randomBytes, verify } from 'node:crypto';

const ISSUER = 'https://id.unidy.com';
const DEVICE_GRANT = 'urn:ietf:params:oauth:grant-type:device_code';

interface Flow {
  deviceCode: string;
  userCode: string;
  jkt: string;
  clientId: string;
  scope: string;
  form: Record<string, string>;
  state: 'pending' | 'allowed' | 'denied' | 'exchanged';
}

interface Grant {
  jkt: string;
  clientId: string;
  refreshTokens: string[]; // every one issued; only the last is alive
  accessTokens: Map<string, number>; // token -> expiry (ms)
  ended: boolean;
}

// A request to Unidy's API, once its token and proof are checked.
export interface ApiRequest {
  method: string;
  path: string;
  query: URLSearchParams;
  json: Record<string, unknown>;
  bytes: Buffer;
  clientId: string;
  scopes: string[];
  // What the sign-in's computer sent when it asked to sign in.
  form: Record<string, string>;
}

export interface Seen {
  method: string;
  path: string;
  headers: Record<string, string>;
  form: Record<string, string>;
  proof: Record<string, unknown>;
}

// Unidy's sign-in service and API as the command line expects them (RFC 8628, RFC 9449,
// RFC 7009), in memory: it checks every proof as core must, and refuses what core must refuse.
export class FakeIdentity {
  readonly seen: Seen[] = [];
  readonly flows: Flow[] = [];
  readonly grants: Grant[] = [];
  private readonly usedJti = new Set<string>();
  person = { unidy_id: 'ana.torres', name: 'Ana Torres' };
  // Tests turn these to make the service misbehave.
  down = false;
  interval = 5;
  expiresIn = 300;
  accessSeconds = 600;
  slowDownOnce = false;
  requireNonce: string | undefined;
  tokenType = 'DPoP';
  // What a renewal or the API answers instead, while set.
  refreshFails: { status: number; error: string } | undefined;
  apiStatus: number | undefined;
  // Unidy's API for the command line, when a test gives one.
  api: ((request: ApiRequest) => Promise<Response>) | undefined;
  verificationUri = `${ISSUER}/device`;
  userCode = 'BCDF-GHJK';

  constructor(private readonly now: () => number) {}

  allow(): void {
    (this.flows.at(-1) as Flow).state = 'allowed';
  }

  deny(): void {
    (this.flows.at(-1) as Flow).state = 'denied';
  }

  // Ends a session from Signed-in devices.
  end(grant = this.grants.at(-1) as Grant): void {
    grant.ended = true;
  }

  fetch: typeof fetch = async (input, init) => {
    if (this.down) throw new TypeError('fetch failed');
    const url = new URL(String(input));
    const method = init?.method ?? 'GET';
    const headers = Object.fromEntries(Object.entries((init?.headers ?? {}) as Record<string, string>).map(([k, v]) => [k.toLowerCase(), v]));
    const form = headers['content-type'] === 'application/x-www-form-urlencoded' ? Object.fromEntries(new URLSearchParams(String(init?.body ?? ''))) : {};
    if (url.origin !== ISSUER) return json(404, { error: 'not_found' });

    const accessToken = headers.authorization?.startsWith('DPoP ') === true ? headers.authorization.slice(5) : undefined;
    const checked = this.checkProof(headers.dpop, method, `${url.origin}${url.pathname}`, accessToken);
    if ('error' in checked) return checked.error;
    this.seen.push({ method, path: url.pathname, headers, form, proof: checked.payload });
    const { jkt } = checked;

    if (method === 'POST' && url.pathname === '/oauth2/device/auth') {
      const flow: Flow = {
        deviceCode: randomBytes(32).toString('base64url'),
        userCode: this.userCode,
        jkt,
        clientId: String(form.client_id),
        scope: String(form.scope),
        form,
        state: 'pending',
      };
      this.flows.push(flow);
      return json(200, {
        device_code: flow.deviceCode,
        user_code: flow.userCode,
        verification_uri: this.verificationUri,
        verification_uri_complete: `${this.verificationUri}?user_code=${flow.userCode}`,
        expires_in: this.expiresIn,
        interval: this.interval,
      });
    }

    if (method === 'POST' && url.pathname === '/oauth2/token' && form.grant_type === DEVICE_GRANT) {
      const flow = this.flows.find((f) => f.deviceCode === form.device_code);
      if (flow === undefined || flow.jkt !== jkt || flow.clientId !== form.client_id) return json(400, { error: 'invalid_grant' });
      if (this.slowDownOnce) {
        this.slowDownOnce = false;
        return json(400, { error: 'slow_down' });
      }
      if (flow.state === 'pending') return json(400, { error: 'authorization_pending' });
      if (flow.state === 'denied') return json(400, { error: 'access_denied' });
      if (flow.state === 'exchanged') return json(400, { error: 'invalid_grant' });
      flow.state = 'exchanged';
      const grant: Grant = { jkt, clientId: flow.clientId, refreshTokens: [], accessTokens: new Map(), ended: false };
      this.grants.push(grant);
      return this.issue(grant);
    }

    if (method === 'POST' && url.pathname === '/oauth2/token' && form.grant_type === 'refresh_token') return json(400, { error: 'unsupported_grant_type' });

    // Core renews: it is core that checks the proof by the computer's key.
    if (method === 'POST' && url.pathname === '/cli/token' && form.grant_type === 'refresh_token') {
      if (this.refreshFails !== undefined) return json(this.refreshFails.status, { error: this.refreshFails.error });
      const grant = this.grants.find((g) => g.refreshTokens.includes(String(form.refresh_token)));
      if (grant === undefined || grant.ended || grant.jkt !== jkt) return json(400, { error: 'invalid_grant' });
      if (grant.refreshTokens.at(-1) !== form.refresh_token) {
        // A used refresh token came back: the whole session ends.
        grant.ended = true;
        return json(400, { error: 'invalid_grant' });
      }
      return this.issue(grant);
    }

    if (method === 'POST' && url.pathname === '/oauth2/revoke') {
      const grant = this.grants.find((g) => g.refreshTokens.includes(String(form.token)));
      if (grant !== undefined) grant.ended = true;
      return new Response(null, { status: 200 });
    }

    if (method === 'GET' && url.pathname === '/cli/session') {
      if (this.apiStatus !== undefined) return json(this.apiStatus, { error: 'invalid_token' });
      const grant = this.grants.find((g) => accessToken !== undefined && g.accessTokens.has(accessToken));
      const alive = grant !== undefined && !grant.ended && grant.jkt === jkt && (grant.accessTokens.get(accessToken as string) as number) > this.now();
      if (!alive) return json(401, { error: 'invalid_token' });
      const flow = this.flows.find((f) => f.jkt === jkt) as Flow;
      return json(200, { ...this.person, computer: flow.form.device_name, key: flow.form.key_hardware === 'true' ? 'hardware' : 'software' });
    }
    if (url.pathname.startsWith('/cli/api/') && this.api !== undefined) {
      const grant = this.grants.find((g) => accessToken !== undefined && g.accessTokens.has(accessToken));
      const alive = grant !== undefined && !grant.ended && grant.jkt === jkt && (grant.accessTokens.get(accessToken as string) as number) > this.now();
      if (!alive) return json(401, { error: 'invalid_token' });
      const flow = this.flows.find((f) => f.jkt === jkt) as Flow;
      const body = init?.body;
      const bytes = body === undefined || body === null ? Buffer.alloc(0) : typeof body === 'string' ? Buffer.from(body) : Buffer.from(body as Uint8Array);
      let parsed: Record<string, unknown> = {};
      if (headers['content-type'] === 'application/json') parsed = JSON.parse(bytes.toString('utf8')) as Record<string, unknown>;
      return this.api({ method, path: url.pathname.slice('/cli/api'.length), query: url.searchParams, json: parsed, bytes, clientId: flow.clientId, scopes: flow.scope.split(' '), form: flow.form });
    }
    return json(404, { error: 'not_found' });
  };

  private issue(grant: Grant): Response {
    const accessToken = randomBytes(24).toString('base64url');
    const refreshToken = randomBytes(24).toString('base64url');
    grant.accessTokens.set(accessToken, this.now() + this.accessSeconds * 1000);
    grant.refreshTokens.push(refreshToken);
    return json(200, { access_token: accessToken, refresh_token: refreshToken, token_type: this.tokenType, expires_in: this.accessSeconds });
  }

  // RFC 9449 §4.3, as core checks it.
  private checkProof(proof: string | undefined, method: string, htu: string, accessToken: string | undefined): { jkt: string; payload: Record<string, unknown> } | { error: Response } {
    const bad = { error: json(400, { error: 'invalid_dpop_proof' }) };
    if (proof === undefined) return bad;
    const [h, p, s] = proof.split('.');
    if (h === undefined || p === undefined || s === undefined) return bad;
    const header = JSON.parse(Buffer.from(h, 'base64url').toString()) as { typ: string; alg: string; jwk: { kty: string; crv: string; x: string; y: string; d?: string } };
    const payload = JSON.parse(Buffer.from(p, 'base64url').toString()) as Record<string, unknown>;
    if (header.typ !== 'dpop+jwt' || header.alg !== 'ES256' || header.jwk.d !== undefined) return bad;
    const key = createPublicKey({ key: header.jwk, format: 'jwk' });
    if (!verify('sha256', Buffer.from(`${h}.${p}`), { key, dsaEncoding: 'ieee-p1363' }, Buffer.from(s, 'base64url'))) return bad;
    if (payload.htm !== method || payload.htu !== htu) return bad;
    if (typeof payload.iat !== 'number' || Math.abs(payload.iat * 1000 - this.now()) > 60_000) return bad;
    if (typeof payload.jti !== 'string' || this.usedJti.has(payload.jti)) return bad;
    this.usedJti.add(payload.jti);
    const ath = accessToken === undefined ? undefined : createHash('sha256').update(accessToken).digest('base64url');
    if (payload.ath !== ath) return bad;
    if (this.requireNonce !== undefined && payload.nonce !== this.requireNonce) {
      return { error: json(400, { error: 'use_dpop_nonce' }, { 'dpop-nonce': this.requireNonce }) };
    }
    const canonical = JSON.stringify({ crv: header.jwk.crv, kty: header.jwk.kty, x: header.jwk.x, y: header.jwk.y });
    return { jkt: createHash('sha256').update(canonical).digest('base64url'), payload };
  }
}

function json(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
}
