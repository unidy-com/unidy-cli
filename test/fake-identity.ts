import { createHash, createPublicKey, randomBytes, verify } from 'node:crypto';

const ISSUER = 'https://id.unidy.com';
const DEVICE_GRANT = 'urn:ietf:params:oauth:grant-type:device_code';

// Each client's scopes: a sign-in that asks for more is refused.
const SCOPES: Record<string, string[]> = {
  'unidy-cli': ['offline_access', 'details.read', 'details.write', 'documents.list', 'documents.read', 'documents.share', 'documents.add', 'contacts.read', 'contacts.write', 'cards.read', 'shares.read', 'shares.end'],
  'unidy-cli-agent': ['offline_access', 'details.read', 'documents.list', 'documents.read', 'documents.share', 'documents.add', 'contacts.read', 'contacts.write', 'cards.read'],
};

// Each address's form: the fields it needs, and those it may also carry. Unidy ignores a field it
// does not know; the stand-in refuses it, so that a misspelt one is seen here.
const FORMS: Record<string, { needs: string[]; may: string[] }> = {
  '/cli/device': { needs: ['client_id', 'scope', 'device_name', 'device_platform', 'key_hardware'], may: ['device_presence', 'approval_key'] },
  [`/cli/token ${DEVICE_GRANT}`]: { needs: ['grant_type', 'client_id', 'device_code'], may: [] },
  '/cli/token refresh_token': { needs: ['grant_type', 'client_id', 'refresh_token'], may: [] },
  '/cli/revoke': { needs: ['token', 'client_id'], may: ['token_type_hint'] },
};

interface Flow {
  deviceCode: string;
  userCode: string;
  jkt: string;
  clientId: string;
  scope: string;
  form: Record<string, string>;
  state: 'pending' | 'allowed' | 'denied' | 'exchanged';
  endsAt: number;
  interval: number;
  polledAt: number | undefined;
  // What its code was exchanged for.
  grant: Grant | undefined;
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

// Unidy's sign-in service and API for the command line (RFC 8628, RFC 9449, RFC 7009), in memory:
// it checks every proof and every field as Unidy does, and refuses what Unidy refuses.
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
  // The sign-in service cannot answer now (503), at every address or at one.
  busy: boolean | string = false;
  // Too many sign-ins were started from this address.
  tooMany = false;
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

    const { pathname } = url;
    if (this.busy === true || this.busy === pathname) return json(503, { error: 'temporarily_unavailable' }, { 'retry-after': '30' });
    const signIn = method === 'POST' && ['/cli/device', '/cli/token', '/cli/revoke'].includes(pathname);
    if (!signIn && pathname !== '/cli/session' && !pathname.startsWith('/cli/api/')) return json(404, { error: 'not_found' });
    if (pathname === '/cli/device' && this.tooMany) return json(429, { error: 'slow_down' }, { 'retry-after': '3600' });
    if (signIn && (headers.authorization !== undefined || headers['content-type'] !== 'application/x-www-form-urlencoded')) return json(400, { error: 'invalid_request' });

    const accessToken = headers.authorization?.startsWith('DPoP ') === true ? headers.authorization.slice(5) : undefined;
    if (!signIn && accessToken === undefined) return json(401, { error: 'invalid_token' });
    const checked = this.checkProof(headers.dpop, method, `${url.origin}${pathname}`, accessToken);
    if ('error' in checked) return signIn ? json(400, checked.error, checked.headers) : json(401, checked.headers === undefined ? { error: 'invalid_token' } : checked.error, checked.headers);
    this.seen.push({ method, path: pathname, headers, form, proof: checked.payload });
    const { jkt } = checked;

    if (signIn) {
      const refused = refusal(pathname, form, jkt);
      if (refused !== undefined) return json(400, { error: refused });
    }

    if (pathname === '/cli/device') {
      const flow: Flow = {
        deviceCode: randomBytes(32).toString('base64url'),
        userCode: this.userCode,
        jkt,
        clientId: form.client_id as string,
        scope: form.scope as string,
        form,
        state: 'pending',
        endsAt: this.now() + this.expiresIn * 1000,
        interval: this.interval,
        polledAt: undefined,
        grant: undefined,
      };
      this.flows.push(flow);
      return json(200, { device_code: flow.deviceCode, user_code: flow.userCode, verification_uri: this.verificationUri, expires_in: this.expiresIn, interval: this.interval });
    }

    if (pathname === '/cli/token' && form.grant_type === DEVICE_GRANT) {
      const at = this.flows.findIndex((f) => f.deviceCode === form.device_code);
      const flow = this.flows[at];
      if (flow === undefined) return json(400, { error: 'invalid_grant' });
      // A second exchange ends what the first got.
      if (flow.grant !== undefined) {
        flow.grant.ended = true;
        return json(400, { error: 'invalid_grant' });
      }
      // Another key or client uses the code up.
      if (flow.jkt !== jkt || flow.clientId !== form.client_id) {
        this.flows.splice(at, 1);
        return json(400, { error: 'invalid_grant' });
      }
      if (this.now() >= flow.endsAt) return json(400, { error: 'expired_token' });
      if (flow.state === 'denied') return json(400, { error: 'access_denied' });
      if (this.slowDownOnce || (flow.state === 'pending' && flow.polledAt !== undefined && this.now() - flow.polledAt < flow.interval * 1000)) {
        this.slowDownOnce = false;
        flow.interval += 5;
        flow.polledAt = this.now();
        return json(400, { error: 'slow_down' });
      }
      flow.polledAt = this.now();
      if (flow.state === 'pending') return json(400, { error: 'authorization_pending' });
      flow.state = 'exchanged';
      flow.grant = { jkt, clientId: flow.clientId, refreshTokens: [], accessTokens: new Map(), ended: false };
      this.grants.push(flow.grant);
      return this.issue(flow.grant);
    }

    if (pathname === '/cli/token') {
      if (this.refreshFails !== undefined) return json(this.refreshFails.status, { error: this.refreshFails.error });
      const grant = this.grants.find((g) => g.refreshTokens.includes(form.refresh_token as string));
      if (grant === undefined || grant.ended || grant.jkt !== jkt || grant.clientId !== form.client_id) return json(400, { error: 'invalid_grant' });
      if (grant.refreshTokens.at(-1) !== form.refresh_token) {
        // A used refresh token came back: the whole session ends.
        grant.ended = true;
        return json(400, { error: 'invalid_grant' });
      }
      return this.issue(grant);
    }

    if (pathname === '/cli/revoke') {
      // Any token of the sign-in ends all of it, for its own key and client alone; the answer is the same.
      const token = form.token as string;
      const grant = this.grants.find((g) => g.refreshTokens.includes(token) || g.accessTokens.has(token));
      if (grant !== undefined && grant.jkt === jkt && grant.clientId === form.client_id) grant.ended = true;
      return new Response(null, { status: 200 });
    }

    if (method === 'GET' && pathname === '/cli/session') {
      if (this.apiStatus !== undefined) return json(this.apiStatus, { error: 'invalid_token' });
      const grant = this.grants.find((g) => accessToken !== undefined && g.accessTokens.has(accessToken));
      const alive = grant !== undefined && !grant.ended && grant.jkt === jkt && (grant.accessTokens.get(accessToken as string) as number) > this.now();
      if (!alive) return json(401, { error: 'invalid_token' });
      const flow = this.flows.find((f) => f.jkt === jkt) as Flow;
      return json(200, { ...this.person, computer: flow.form.device_name, key: flow.form.key_hardware === 'true' ? 'hardware' : 'software' });
    }
    if (pathname.startsWith('/cli/api/') && this.api !== undefined) {
      const grant = this.grants.find((g) => accessToken !== undefined && g.accessTokens.has(accessToken));
      const alive = grant !== undefined && !grant.ended && grant.jkt === jkt && (grant.accessTokens.get(accessToken as string) as number) > this.now();
      if (!alive) return json(401, { error: 'invalid_token' });
      const flow = this.flows.find((f) => f.jkt === jkt) as Flow;
      const body = init?.body;
      const bytes = body === undefined || body === null ? Buffer.alloc(0) : typeof body === 'string' ? Buffer.from(body) : Buffer.from(body as Uint8Array);
      let parsed: Record<string, unknown> = {};
      if (headers['content-type'] === 'application/json') parsed = JSON.parse(bytes.toString('utf8')) as Record<string, unknown>;
      return this.api({ method, path: pathname.slice('/cli/api'.length), query: url.searchParams, json: parsed, bytes, clientId: flow.clientId, scopes: flow.scope.split(' '), form: flow.form });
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
  private checkProof(proof: string | undefined, method: string, htu: string, accessToken: string | undefined): { jkt: string; payload: Record<string, unknown> } | { error: { error: string }; headers?: Record<string, string> } {
    const bad = { error: { error: 'invalid_dpop_proof' } };
    if (proof === undefined) return bad;
    const [h, p, s] = proof.split('.');
    if (h === undefined || p === undefined || s === undefined) return bad;
    const header = JSON.parse(Buffer.from(h, 'base64url').toString()) as { typ: string; alg: string; jwk: Jwk };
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
      return { error: { error: 'use_dpop_nonce' }, headers: { 'dpop-nonce': this.requireNonce } };
    }
    return { jkt: thumbprint(header.jwk), payload };
  }
}

// What a sign-in form is refused for, as OAuth's code; undefined when it is as it must be.
function refusal(path: string, form: Record<string, string>, jkt: string): string | undefined {
  const scopes = SCOPES[form.client_id ?? ''];
  if (scopes === undefined) return 'invalid_client';
  if (path === '/cli/token' && ![undefined, '', DEVICE_GRANT, 'refresh_token'].includes(form.grant_type)) return 'unsupported_grant_type';
  const fields = FORMS[path === '/cli/token' ? `${path} ${form.grant_type}` : path];
  if (fields === undefined) return 'invalid_request';
  const scopeless = fields.needs.filter((f) => f !== 'scope');
  if (scopeless.some((f) => (form[f] ?? '').trim() === '') || Object.keys(form).some((f) => ![...fields.needs, ...fields.may].includes(f))) return 'invalid_request';
  if (path !== '/cli/device') return undefined;
  if ((form.device_name as string).length > 100 || !['darwin', 'win32', 'linux'].includes(form.device_platform as string)) return 'invalid_request';
  if (!['true', 'false'].includes(form.key_hardware as string) || ![undefined, 'true', 'false'].includes(form.device_presence)) return 'invalid_request';
  if (form.approval_key !== undefined) {
    try {
      const jwk = JSON.parse(form.approval_key) as Jwk;
      if (jwk.d !== undefined || jwk.crv !== 'P-256') return 'invalid_request';
      createPublicKey({ key: jwk, format: 'jwk' });
      // One key never both signs the requests and approves the changes.
      if (thumbprint(jwk) === jkt) return 'invalid_request';
    } catch {
      return 'invalid_request';
    }
  }
  const asked = (form.scope ?? '').split(' ').filter((s) => s !== '');
  return asked.length === 0 || asked.some((s) => !scopes.includes(s)) ? 'invalid_scope' : undefined;
}

type Jwk = { kty: string; crv: string; x: string; y: string; d?: string };

// RFC 7638.
function thumbprint({ crv, kty, x, y }: Jwk): string {
  return createHash('sha256').update(JSON.stringify({ crv, kty, x, y })).digest('base64url');
}

function json(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
}
