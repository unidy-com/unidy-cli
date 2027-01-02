import { createPublicKey, generateKeyPairSync, sign, type KeyObject } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { proof } from '../src/session/dpop.ts';
import type { Jwk, Keychain } from '../src/session/keychain.ts';
import { AGENT, CLI } from '../src/session/profile.ts';
import { FakeIdentity } from './fake-identity.ts';

// The stand-in refuses what Unidy refuses: a client that passes against it is one Unidy answers.
const DEVICE_GRANT = 'urn:ietf:params:oauth:grant-type:device_code';
const newKey = (): KeyObject => generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey;
const publicOf = (key: KeyObject): Jwk => createPublicKey(key).export({ format: 'jwk' }) as Jwk;

function setup() {
  let nowMs = Date.UTC(2026, 11, 2, 10, 0, 0);
  const id = new FakeIdentity(() => nowMs);
  const mine = newKey();
  const send = async (path: string, form: Record<string, string>, key: KeyObject | undefined = mine, headers: Record<string, string> = {}) => {
    const url = `https://id.unidy.com${path}`;
    const keychain = { sign: async (_: string, message: Buffer) => sign('sha256', message, { key: key as KeyObject, dsaEncoding: 'ieee-p1363' }) } as unknown as Keychain;
    const dpop = await proof(keychain, '', publicOf(key), { method: 'POST', url, nowMs });
    const response = await id.fetch(url, { method: 'POST', body: new URLSearchParams(form).toString(), headers: { 'content-type': 'application/x-www-form-urlencoded', dpop, ...headers } });
    const answer = (await response.json().catch(() => ({}))) as Record<string, string>;
    return { status: response.status, ...answer } as { status: number } & Record<string, string>;
  };
  const start = (more: Record<string, string> = {}) => send('/cli/device', { ...START, ...more });
  const exchange = (deviceCode: string, key = mine, client = 'unidy-cli') => send('/cli/token', { grant_type: DEVICE_GRANT, device_code: deviceCode, client_id: client }, key);
  const signedIn = async () => {
    const { device_code } = await start();
    id.allow();
    return { code: device_code as string, tokens: await exchange(device_code as string) };
  };
  const renew = (token: string, key = mine, client = 'unidy-cli') => send('/cli/token', { grant_type: 'refresh_token', refresh_token: token, client_id: client }, key);
  const revoke = (token: string, key = mine, client = 'unidy-cli') => send('/cli/revoke', { token, client_id: client }, key);
  return { id, mine, send, start, exchange, signedIn, renew, revoke, pass: (ms: number) => (nowMs += ms) };
}

const START = { client_id: 'unidy-cli', scope: CLI.scopes.join(' '), device_name: 'ana-laptop', device_platform: 'darwin', key_hardware: 'true' };

describe('the stand-in for the sign-in service', () => {
  it('takes the start of each client, and no more than its scopes', async () => {
    const t = setup();
    expect((await t.start()).status).toBe(200);
    expect((await t.start({ client_id: 'unidy-cli-agent', scope: AGENT.scopes.join(' ') })).status).toBe(200);
    expect((await t.start({ client_id: 'unidy-cli-agent' })).error).toBe('invalid_scope');
    expect((await t.start({ scope: '' })).error).toBe('invalid_scope');
    expect((await t.start({ client_id: 'another' })).error).toBe('invalid_client');
  });

  it('refuses a start with a field missing, unknown or not what it must be', async () => {
    const t = setup();
    for (const field of ['device_name', 'device_platform', 'key_hardware']) {
      const { [field]: _, ...rest } = START as Record<string, string>;
      expect((await t.send('/cli/device', rest)).error, field).toBe('invalid_request');
    }
    const odd = { device_name: 'a'.repeat(101), device_platform: 'plan9', key_hardware: 'yes', device_presence: '1', approval_key: '{}', computer: 'x' };
    for (const [field, value] of Object.entries(odd)) expect((await t.start({ [field]: value })).error, field).toBe('invalid_request');
    expect((await t.start({ approval_key: JSON.stringify(publicOf(t.mine)) })).error).toBe('invalid_request');
    expect((await t.start({ approval_key: JSON.stringify(publicOf(newKey())) })).status).toBe(200);
  });

  it('refuses every address without a proof, with a token beside it, or in another form', async () => {
    const t = setup();
    for (const path of ['/cli/device', '/cli/token', '/cli/revoke']) {
      expect((await t.send(path, START, t.mine, { dpop: '' })).error, path).toBe('invalid_dpop_proof');
      expect((await t.send(path, START, t.mine, { authorization: 'DPoP x' })).error, path).toBe('invalid_request');
      expect((await t.send(path, START, t.mine, { 'content-type': 'application/json' })).error, path).toBe('invalid_request');
    }
  });

  it('exchanges a code once, for its own key and client, while it lasts', async () => {
    const t = setup();
    const early = (await t.start()).device_code as string;
    expect((await t.exchange(early)).error).toBe('authorization_pending');
    expect((await t.exchange(early)).error).toBe('slow_down');
    t.pass(300_000);
    expect((await t.exchange(early)).error).toBe('expired_token');

    for (const [key, client] of [[newKey(), 'unidy-cli'], [t.mine, 'unidy-cli-agent']] as const) {
      const code = (await t.start()).device_code as string;
      t.id.allow();
      expect((await t.exchange(code, key, client)).error).toBe('invalid_grant');
      expect((await t.exchange(code)).error).toBe('invalid_grant');
    }

    const { code, tokens } = await t.signedIn();
    expect(tokens.status).toBe(200);
    expect((await t.exchange(code)).error).toBe('invalid_grant');
    expect((await t.renew(tokens.refresh_token as string)).error).toBe('invalid_grant');
    expect((await t.send('/cli/token', { grant_type: 'password', client_id: 'unidy-cli' })).error).toBe('unsupported_grant_type');
    expect((await t.send('/cli/token', { client_id: 'unidy-cli' })).error).toBe('invalid_request');
  });

  it('renews and ends a sign-in for its own key and client alone, and ends all of it by any of its tokens', async () => {
    const t = setup();
    for (const token of ['access_token', 'refresh_token']) {
      const { tokens } = await t.signedIn();
      const first = tokens.refresh_token as string;
      expect((await t.renew(first, newKey())).error).toBe('invalid_grant');
      expect((await t.revoke(first, newKey())).status).toBe(200);
      expect((await t.revoke(first, t.mine, 'unidy-cli-agent')).status).toBe(200);
      const renewed = await t.renew(first);
      expect(renewed.status).toBe(200);
      expect((await t.revoke(tokens[token] as string)).status).toBe(200);
      expect((await t.renew(renewed.refresh_token as string)).error, token).toBe('invalid_grant');
    }
    expect((await t.revoke('unknown')).status).toBe(200);
  });
});
