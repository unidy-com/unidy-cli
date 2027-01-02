import { describe, expect, it } from 'vitest';
import { commandTree } from '../src/commands.ts';
import { EXIT_FAILED, EXIT_OK } from '../src/main.ts';
import { AGENT, CLI } from '../src/session/profile.ts';
import type { Command } from '../src/types.ts';
import { jwkOf, LINUX, MAC, WINDOWS } from './memory-helper.ts';
import { world } from './world.ts';

describe('unidy login (L1, L2, L4)', () => {
  it('shows the link and the code to type, then keeps the sign-in once the page allows it', async () => {
    const w = world();
    const { exit, out, err } = await w.signIn();
    expect(err).toEqual([]);
    expect(exit).toBe(EXIT_OK);
    expect(out).toEqual([
      'Open https://id.unidy.com/device in your browser and sign in with your second step.',
      'Then type this code there: BCDF-GHJK',
      'Type it only because you ran this command yourself, just now. Unidy never sends you a code to type.',
      'Waiting for you to allow it there. The code works for 5 minutes.',
      'You are signed in as Ana Torres (ana.torres).',
      "Your sign-in stays in this computer's keychain. To end it, run `unidy logout`.",
    ]);
  });

  it('never shows a link that carries the code', async () => {
    const w = world();
    const { out } = await w.signIn();
    expect(out.join('\n')).not.toContain('user_code=');
    const json = await world().signIn(['login', '--json']);
    expect(json.out.join('\n')).not.toContain('user_code=');
    expect(JSON.parse(json.out[0] as string)).toEqual({ verification_uri: 'https://id.unidy.com/device', user_code: 'BCDF-GHJK', expires_in: 300 });
    expect(JSON.parse(json.out[1] as string)).toEqual({ signed_in: true, unidy_id: 'ana.torres', name: 'Ana Torres', key: 'hardware', earlier_ended: null });
  });

  it('asks as the public client of the command line, for its scopes, naming the computer', async () => {
    const w = world();
    await w.signIn();
    const start = w.id.seen[0];
    expect(start?.path).toBe('/cli/device');
    expect(start?.form).toMatchObject({ client_id: 'unidy-cli', scope: CLI.scopes.join(' '), device_name: 'ana-laptop', device_platform: 'darwin', key_hardware: 'true', device_presence: 'true' });
    expect(Object.keys(start?.form ?? {})).not.toContain('client_secret');
    for (const never of ['passwords', 'codes', 'staff', 'account', 'kit', 'payments', 'pin']) expect(CLI.scopes.join(' ')).not.toContain(never);
  });

  it('asks at the pace the service sets, and slower when told', async () => {
    const w = world();
    w.id.slowDownOnce = true;
    w.meanwhile.push(() => undefined, () => undefined, () => w.id.allow());
    expect((await w.unidy(['login'])).exit).toBe(EXIT_OK);
    // 5 s, told to slow down, then 10 s each time until the page allows it.
    expect(w.waits).toEqual([5000, 10000, 10000]);
  });

  it('keeps nothing when the page denies it, the code ends or Unidy does not answer', async () => {
    const denied = world();
    denied.meanwhile.push(() => denied.id.deny());
    expect((await denied.unidy(['login'])).err).toEqual(['The page did not allow the sign-in, so nothing was kept on this computer.']);

    const expired = world();
    expired.id.expiresIn = 12;
    expect((await expired.unidy(['login'])).err).toEqual(['The code ended before the page allowed it. Run the command again for a new one.']);

    const down = world();
    down.id.down = true;
    const { exit, err } = await down.unidy(['login']);
    expect(exit).toBe(EXIT_FAILED);
    expect(err).toEqual(['Unidy did not answer, so you are not signed in yet. Check your connection and run the command again.']);

    for (const w of [denied, expired, down]) {
      expect(w.mac.items.size).toBe(0);
      expect(w.mac.keys.size).toBe(0);
      expect(w.mac.approvalKeys.size).toBe(0);
    }
    // A sign-in that fails beside one that is kept leaves that one, and its approval key, alone.
    const kept = world();
    await kept.signIn();
    kept.meanwhile.push(() => kept.id.deny());
    await kept.unidy(['login']);
    expect([kept.mac.items.size, kept.mac.keys.size, kept.mac.approvalKeys.size]).toEqual([1, 1, 1]);
    expect((await kept.unidy(['whoami'])).exit).toBe(EXIT_OK);
  });

  it('says it when too many sign-ins were started, and when Unidy cannot start or finish one', async () => {
    const many = world();
    many.id.tooMany = true;
    expect((await many.unidy(['login'])).err).toEqual(['Many sign-ins were started from your connection in a short time. Run the command again in an hour.']);

    const busy = world();
    busy.id.busy = true;
    expect((await busy.unidy(['login'])).err).toEqual(['Unidy did not answer, so you are not signed in yet. Check your connection and run the command again.']);

    // The code ended at Unidy: another key tried it, or its answer was lost on the way.
    const used = world();
    used.meanwhile.push(() => used.id.flows.pop());
    expect((await used.unidy(['login'])).err).toEqual(['Unidy did not accept the sign-in (invalid_grant). Run the command again for a new code.']);

    for (const w of [many, busy, used]) expect([w.mac.items.size, w.mac.keys.size, w.mac.approvalKeys.size]).toEqual([0, 0, 0]);
  });

  it('goes on waiting while Unidy cannot answer for a moment', async () => {
    const w = world();
    w.meanwhile.push(
      () => (w.id.busy = true),
      () => {
        w.id.busy = false;
        w.id.down = true;
      },
      () => {
        w.id.down = false;
        w.id.allow();
      },
    );
    expect((await w.unidy(['login'])).exit).toBe(EXIT_OK);
    expect(w.waits).toEqual([5000, 10000, 15000]);
  });

  it('names the platform when the computer has no name to give', async () => {
    const w = world();
    expect((await w.signIn(['login'], { computerName: ' ' })).exit).toBe(EXIT_OK);
    expect(w.id.seen[0]?.form.device_name).toBe('darwin');
  });

  it('shows only a code and a link that are what they must be', async () => {
    const elsewhere = world();
    elsewhere.id.verificationUri = 'https://id.unidy.com.evil.example/device';
    expect((await elsewhere.unidy(['login'])).out).toEqual([]);
    const odd = world();
    odd.id.userCode = '\u001b[2JBCDF';
    const { out, err } = await odd.unidy(['login']);
    expect(out).toEqual([]);
    expect(err).toEqual(['Unidy did not answer, so you are not signed in yet. Check your connection and run the command again.']);
    expect(odd.mac.keys.size).toBe(0);
  });

  it('shows the link without its control characters', async () => {
    const w = world();
    w.id.verificationUri = 'https://id.unidy.com/device\u001b[2J\u202e';
    expect((await w.signIn()).out[0]).toBe('Open https://id.unidy.com/device [2J in your browser and sign in with your second step.');
    const json = await w.signIn(['login', '--json']);
    expect(JSON.parse(json.out[0] as string).verification_uri).toBe('https://id.unidy.com/device [2J');
  });

  it('prints what Unidy answers without its control characters', async () => {
    const w = world();
    w.id.person = { unidy_id: 'ana.torres', name: 'Ana\u001b[31m Torres‮\n' };
    const { out } = await w.signIn();
    expect(out[4]).toBe('You are signed in as Ana [31m Torres (ana.torres).');
  });
});

describe('where the sign-in is kept (T1, T2)', () => {
  it('keeps it in the keychain only, bound to a key made for it', async () => {
    const w = world();
    await w.signIn();
    expect([...w.mac.items.keys()]).toEqual(['session']);
    const kept = w.mac.kept() as { key: string; jwk: object; hardware: boolean; refreshToken: string };
    expect(kept.key).toMatch(/^key\.[0-9a-f]{12}$/);
    expect([...w.mac.keys.keys()]).toEqual([kept.key]);
    expect(kept.jwk).toEqual(jwkOf(w.mac.keys.get(kept.key) as never));
    expect(kept.refreshToken).toBe(w.id.grants[0]?.refreshTokens.at(-1));
  });

  it('refuses to sign in where no keychain answers, before asking Unidy anything', async () => {
    const w = world({ ...LINUX, keychain: false });
    const { exit, err } = await w.unidy(['login'], { answers: ['yes'] });
    expect(exit).toBe(EXIT_FAILED);
    expect(err[0]).toContain("unidy keeps your sign-in in your computer's keychain, never in a file.");
    expect(w.id.seen).toEqual([]);
  });

  it('proves every request with the key: the token alone gets nothing', async () => {
    const w = world();
    await w.signIn();
    expect(w.id.seen.map((s) => s.path)).toEqual(['/cli/device', '/cli/token', '/cli/session']);
    for (const s of w.id.seen) expect(s.headers.dpop).toBeDefined();
    const api = w.id.seen[2];
    expect(api?.headers.authorization).toMatch(/^DPoP /);
    expect(typeof api?.proof.ath).toBe('string');
    // The same token, sent from elsewhere without a proof by the key, is refused.
    const stolen = await w.id.fetch('https://id.unidy.com/cli/session', { headers: { authorization: api?.headers.authorization as string } });
    expect(stolen.status).toBe(401);
  });

  it('takes only a token bound to the key, never a bearer token', async () => {
    const w = world();
    w.id.tokenType = 'Bearer';
    const { exit } = await w.signIn();
    expect(exit).toBe(EXIT_FAILED);
    expect(w.mac.items.size).toBe(0);
    expect(w.mac.keys.size).toBe(0);
    // It stops there, without asking again.
    expect(w.waits).toHaveLength(1);
  });

  it("puts the service's nonce in its proofs when asked", async () => {
    const w = world();
    w.id.requireNonce = 'n-1';
    expect((await w.signIn()).exit).toBe(EXIT_OK);
    expect(w.id.seen.every((s) => s.proof.nonce === 'n-1')).toBe(true);
  });

  it('asks for a yes before keeping a software key, on Linux and on a Windows PC without a chip, before anything is made', async () => {
    const question = 'This computer keeps the key that guards your sign-in in software, where a program you run could copy it.';
    const noTpm = { ...WINDOWS, hardwareKeys: false };
    for (const computer of [LINUX, noTpm]) {
      const yes = world(computer);
      const said = await yes.signIn(['login'], { answers: ['Yes'] });
      expect(said.err[0], computer.platform).toContain(question);
      expect(said.err[0]).toContain('this sign-in ends sooner and opens no passwords or codes');
      expect(said.exit).toBe(EXIT_OK);
      expect(yes.id.seen[0]?.form.key_hardware).toBe('false');
      expect((await yes.unidy(['whoami'])).out[1]).toBe('Signed-in devices lists this computer as “ana-laptop”, with a software key.');

      for (const answer of ['y', '', 'no', 'yes please']) {
        const no = world(computer);
        const refused = await no.unidy(['login'], { answers: [answer] });
        expect(refused.err.slice(1), answer).toEqual(['Nothing was kept on this computer. Run the command again when you want to sign in.']);
        expect(no.id.seen).toEqual([]);
        expect(no.mac.asked).toEqual(['hello']);
      }

      const script = world(computer);
      expect((await script.unidy(['login'])).err).toEqual(['Run this in a terminal, where you can answer its question about the key on this computer.']);
      expect(script.mac.keys.size).toBe(0);
    }
  });

  it('asks the same when the chip is there and will not make the key', async () => {
    const refuses = { ...WINDOWS, chipRefuses: true };
    const no = world(refuses);
    const declined = await no.unidy(['login'], { answers: ['no'] });
    expect(declined.err[0]).toContain('To sign in with a software key, type yes: ');
    expect(no.id.seen).toEqual([]);
    expect(no.mac.keys.size).toBe(0);
    const yes = world(refuses);
    expect((await yes.signIn(['login'], { answers: ['yes'] })).exit).toBe(EXIT_OK);
    expect(yes.id.seen[0]?.form.key_hardware).toBe('false');
  });

  it('asks nothing where a chip keeps the key, nor on a Mac, whose key only unidy\'s helper opens', async () => {
    for (const computer of [WINDOWS, MAC, { ...MAC, hardwareKeys: false }]) {
      const w = world(computer);
      const { err, out, exit } = await w.signIn();
      expect(err).toEqual([]);
      expect(out[0]).toContain('Open https://id.unidy.com/device');
      expect(exit).toBe(EXIT_OK);
    }
  });

  it('takes the yes in the language it asked in, with or without its accent', async () => {
    for (const answer of ['sí', 'si', 'SÍ']) {
      const w = world(LINUX);
      const { err, exit } = await w.signIn(['login'], { answers: [answer], locale: 'es-ES' });
      expect(err[0]).toContain('Para iniciar sesión con una clave por software, escribe sí: ');
      expect(exit, answer).toBe(EXIT_OK);
    }
    const w = world(LINUX);
    expect((await w.unidy(['login'], { answers: ['yes'], locale: 'ca-ES' })).exit).toBe(EXIT_FAILED);
  });

  it('registers the approval key where the computer approves changes itself, and keeps it across sign-ins', async () => {
    const w = world();
    await w.signIn();
    const sent = JSON.parse(w.id.flows[0]?.form.approval_key as string) as object;
    expect(sent).toEqual(jwkOf(w.mac.approvalKeys.get('approval') as never));
    await w.signIn();
    expect(JSON.parse(w.id.flows[1]?.form.approval_key as string)).toEqual(sent);

    const linux = world(LINUX);
    await linux.signIn(['login'], { answers: ['yes'] });
    expect(linux.id.flows[0]?.form.approval_key).toBeUndefined();
  });

  it('renews by signing in again: the earlier session is ended and its key removed', async () => {
    const w = world();
    await w.signIn();
    const first = (w.mac.kept() as { key: string }).key;
    await w.signIn();
    const second = (w.mac.kept() as { key: string }).key;
    expect(second).not.toBe(first);
    expect([...w.mac.keys.keys()]).toEqual([second]);
    expect(w.id.grants.map((g) => g.ended)).toEqual([true, false]);
  });

  it('says so when the earlier session could not be ended at Unidy', async () => {
    const w = world();
    await w.signIn();
    w.id.busy = '/cli/revoke';
    const { exit, out } = await w.signIn();
    expect(exit).toBe(EXIT_OK);
    expect(out.at(-1)).toBe('Unidy did not answer to end the earlier sign-in of this computer: to be sure, end it in Signed-in devices, in the Unidy app.');
    expect(w.id.grants.map((g) => g.ended)).toEqual([false, false]);
  });

  it('tells a script whether the earlier session was ended', async () => {
    const w = world();
    await w.signIn();
    expect(JSON.parse((await w.signIn(['login', '--json'])).out.at(-1) as string).earlier_ended).toBe(true);
    w.id.busy = '/cli/revoke';
    expect(JSON.parse((await w.signIn(['login', '--json'])).out.at(-1) as string).earlier_ended).toBe(false);
  });

  it('ends at Unidy a sign-in the keychain did not keep, and removes its key', async () => {
    const w = world();
    w.mac.failing.add('item.set');
    const { exit, err } = await w.signIn();
    expect(exit).toBe(EXIT_FAILED);
    expect(err).toEqual([
      'This computer did not keep the new sign-in: unlock your keychain, then run the command again. The new sign-in was ended at Unidy. Its key was removed from this computer.',
    ]);
    expect(w.id.grants.map((g) => g.ended)).toEqual([true]);
    expect([w.mac.items.size, w.mac.keys.size, w.mac.approvalKeys.size]).toEqual([0, 0, 0]);
  });

  it('says where to end a sign-in the keychain did not keep and Unidy did not end', async () => {
    const w = world();
    w.mac.failing.add('item.set');
    w.id.busy = '/cli/revoke';
    const { exit, err } = await w.signIn();
    expect(exit).toBe(EXIT_FAILED);
    expect(err).toEqual([
      'This computer did not keep the new sign-in: unlock your keychain, then run the command again. Unidy did not answer to end the new sign-in: end it in Signed-in devices, in the Unidy app. Its key was removed from this computer.',
    ]);
    expect(w.id.grants.map((g) => g.ended)).toEqual([false]);
    expect(w.mac.keys.size).toBe(0);
  });

  it('says so when the key of a sign-in that was not kept could not be removed', async () => {
    const w = world();
    w.mac.failing.add('item.set').add('key.delete');
    const { err } = await w.signIn();
    expect(err[0]).toContain('The new sign-in was ended at Unidy. Its key stays on this computer and opens nothing without the sign-in.');
    expect(w.id.grants.map((g) => g.ended)).toEqual([true]);
  });

  it('leaves the earlier sign-in working when the keychain did not keep the new one', async () => {
    const w = world();
    await w.signIn();
    const before = w.mac.kept();
    w.mac.failing.add('item.set');
    expect((await w.signIn()).exit).toBe(EXIT_FAILED);
    expect(w.mac.kept()).toEqual(before);
    expect([...w.mac.keys.keys()]).toEqual([before?.key]);
    expect(w.mac.approvalKeys.size).toBe(1);
    expect(w.id.grants.map((g) => g.ended)).toEqual([false, true]);
    expect((await w.unidy(['whoami'])).exit).toBe(EXIT_OK);
  });
});

describe('using the sign-in (T3, T4, T6)', () => {
  it('says who is signed in, and where the key lives', async () => {
    const w = world();
    await w.signIn();
    expect((await w.unidy(['whoami'])).out).toEqual([
      'You are signed in as Ana Torres (ana.torres).',
      "Signed-in devices lists this computer as “ana-laptop”, with its key in the computer's security chip.",
    ]);
    const linux = world(LINUX);
    await linux.signIn(['login'], { answers: ['yes'] });
    expect((await linux.unidy(['whoami'])).out[1]).toBe('Signed-in devices lists this computer as “ana-laptop”, with a software key.');
    expect(JSON.parse((await linux.unidy(['whoami', '--json'])).out.join(''))).toEqual({ unidy_id: 'ana.torres', name: 'Ana Torres', computer: 'ana-laptop', key: 'software' });
  });

  it('says how to sign in when there is no sign-in', async () => {
    const w = world();
    const { exit, err } = await w.unidy(['whoami']);
    expect(exit).toBe(EXIT_FAILED);
    expect(err).toEqual(['Sign in first with `unidy login`.']);
  });

  it('uses the access token while it lasts, then renews it, each refresh token once', async () => {
    const w = world();
    await w.signIn();
    await w.unidy(['whoami']);
    expect(w.id.seen.filter((s) => s.form.grant_type === 'refresh_token')).toHaveLength(0);
    w.pass(11 * 60_000);
    expect((await w.unidy(['whoami'])).exit).toBe(EXIT_OK);
    w.pass(11 * 60_000);
    expect((await w.unidy(['whoami'])).exit).toBe(EXIT_OK);
    const refreshes = w.id.seen.filter((s) => s.form.grant_type === 'refresh_token').map((s) => s.form.refresh_token);
    expect(w.id.seen.filter((s) => s.form.grant_type === 'refresh_token').map((s) => s.path)).toEqual(['/cli/token', '/cli/token']);
    expect(refreshes).toEqual(w.id.grants[0]?.refreshTokens.slice(0, 2));
    expect((w.mac.kept() as { refreshToken: string }).refreshToken).toBe(w.id.grants[0]?.refreshTokens.at(-1));
  });

  it('renews once when several unidy run at the same moment', async () => {
    const w = world();
    await w.signIn();
    w.pass(11 * 60_000);
    const all = await Promise.all([w.unidy(['whoami']), w.unidy(['whoami']), w.unidy(['whoami'])]);
    expect(all.map((r) => r.exit)).toEqual([EXIT_OK, EXIT_OK, EXIT_OK]);
    expect(w.id.seen.filter((s) => s.form.grant_type === 'refresh_token')).toHaveLength(1);
    expect(w.id.grants[0]?.ended).toBe(false);
  });

  it('removes a sign-in that Unidy ended, and says how to sign in again', async () => {
    for (const afterMs of [0, 11 * 60_000]) {
      const w = world();
      await w.signIn();
      w.pass(afterMs);
      w.id.end();
      const { exit, err } = await w.unidy(['whoami']);
      expect(exit).toBe(EXIT_FAILED);
      expect(err).toEqual(['Your sign-in on this computer ended. Sign in again with `unidy login`.']);
      expect([w.mac.items.size, w.mac.keys.size, w.mac.approvalKeys.size]).toEqual([0, 0, 0]);
    }
  });

  it('keeps the sign-in when Unidy is busy, failing, or refuses a token it just gave', async () => {
    for (const fails of [{ status: 429, error: 'rate_limited' }, { status: 503, error: 'server_error' }, { status: 400, error: 'invalid_request' }]) {
      const w = world();
      await w.signIn();
      w.pass(11 * 60_000);
      w.id.refreshFails = fails;
      expect((await w.unidy(['whoami'])).err, fails.error).toEqual(['Unidy did not answer. Check your connection and try again.']);
      w.id.refreshFails = undefined;
      expect((await w.unidy(['whoami'])).exit).toBe(EXIT_OK);
    }
    const w = world();
    await w.signIn();
    w.id.apiStatus = 401;
    expect((await w.unidy(['whoami'])).err).toEqual(["Unidy did not accept this computer's sign-in just now. Try again in a moment, or sign in again with `unidy login`."]);
    w.id.apiStatus = undefined;
    expect((await w.unidy(['whoami'])).exit).toBe(EXIT_OK);
  });

  it('prints no token, code or key with --debug', async () => {
    const w = world();
    const login = await w.signIn(['login', '--debug']);
    w.pass(11 * 60_000);
    const later = await w.unidy(['whoami', '--debug']);
    const shown = [...login.out, ...login.err, ...later.out, ...later.err].join('\n');
    expect(shown).toContain('/cli/token');
    const grant = w.id.grants[0];
    for (const secret of [...(grant?.refreshTokens ?? []), ...(grant?.accessTokens.keys() ?? []), w.id.flows[0]?.deviceCode as string]) expect(shown).not.toContain(secret);
  });

  it('keeps the sign-in when Unidy only fails to answer', async () => {
    const w = world();
    await w.signIn();
    w.pass(11 * 60_000);
    w.id.down = true;
    expect((await w.unidy(['whoami'])).err).toEqual(['Unidy did not answer. Check your connection and try again.']);
    expect(w.mac.items.size).toBe(1);
    w.id.down = false;
    expect((await w.unidy(['whoami'])).exit).toBe(EXIT_OK);
  });
});

describe('unidy logout (T5)', () => {
  it('ends the session at Unidy, then removes it, its key and the approval key', async () => {
    const w = world();
    await w.signIn();
    const { exit, out } = await w.unidy(['logout']);
    expect(exit).toBe(EXIT_OK);
    expect(out).toEqual(['You are signed out, and nothing of your sign-in is left on this computer.']);
    expect(w.id.grants[0]?.ended).toBe(true);
    expect([w.mac.items.size, w.mac.keys.size, w.mac.approvalKeys.size]).toEqual([0, 0, 0]);
    expect((await w.unidy(['logout'])).out).toEqual(['No sign-in is kept on this computer.']);
  });

  it('ends all of it: no token it was ever given opens anything again', async () => {
    const w = world();
    await w.signIn();
    w.pass(11 * 60_000);
    await w.unidy(['whoami']);
    const mine = new Map(w.mac.keys);
    const kept = new Map(w.mac.items);
    await w.unidy(['logout']);
    expect(w.id.seen.at(-1)).toMatchObject({ path: '/cli/revoke', form: { client_id: 'unidy-cli' } });
    // Even a copy of the keychain from before, its key included.
    for (const [name, key] of mine) w.mac.keys.set(name, key);
    for (const [name, value] of kept) w.mac.items.set(name, value);
    expect((await w.unidy(['whoami'])).err).toEqual(['Your sign-in on this computer ended. Sign in again with `unidy login`.']);
  });

  it('waits for a renewal under way, so nothing is saved back after it', async () => {
    const w = world();
    await w.signIn();
    w.pass(11 * 60_000);
    // Another unidy is renewing: it holds the lock until its answer comes.
    const { mkdirSync, rmdirSync } = await import('node:fs');
    const { join } = await import('node:path');
    const lock = join(w.stateDir, 'renew.lock');
    mkdirSync(lock);
    let renewing = true;
    w.meanwhile.push(
      () => expect(w.id.grants[0]?.ended).toBe(false),
      () => {
        renewing = false;
        rmdirSync(lock);
      },
    );
    const { exit } = await w.unidy(['logout']);
    expect(renewing).toBe(false);
    expect(exit).toBe(EXIT_OK);
    expect(w.id.grants[0]?.ended).toBe(true);
    expect([w.mac.items.size, w.mac.keys.size, w.mac.approvalKeys.size]).toEqual([0, 0, 0]);

    // The same for a new sign-in: it saves only once the lock is free.
    const again = world();
    await again.signIn();
    const held = join(again.stateDir, 'renew.lock');
    again.meanwhile.push(
      () => {
        again.id.allow();
        mkdirSync(held);
      },
      () => expect(again.id.grants).toHaveLength(2),
      () => rmdirSync(held),
    );
    expect((await again.unidy(['login'])).exit).toBe(EXIT_OK);
    expect(again.id.grants.map((g) => g.ended)).toEqual([true, false]);
    expect((await again.unidy(['whoami'])).exit).toBe(EXIT_OK);
  });

  it('says so when only this computer forgot it', async () => {
    for (const fails of ['down', 'busy'] as const) {
      const w = world();
      await w.signIn();
      w.id[fails] = true;
      const { exit, err } = await w.unidy(['logout']);
      expect(exit).toBe(EXIT_FAILED);
      expect(err[0]).toContain('Your sign-in is removed from this computer. Unidy did not answer to end it there too');
      expect(w.id.grants[0]?.ended).toBe(false);
      expect([w.mac.items.size, w.mac.keys.size, w.mac.approvalKeys.size]).toEqual([0, 0, 0]);
    }
  });
});

describe("the AI agents' own sign-in (A1)", () => {
  it('is apart from unidy\'s, narrower, and reached by a helper limited to its names', async () => {
    const w = world();
    await w.signIn();
    const { out } = await w.signIn(['mcp', 'login']);
    expect(out.slice(-2)).toEqual([
      'The AI agents on this computer are signed in as Ana Torres (ana.torres), apart from unidy itself.',
      'They read what `unidy mcp` offers, and you approve each change. To end it, run `unidy mcp logout`.',
    ]);
    expect([...w.mac.items.keys()].sort()).toEqual(['mcp.session', 'session']);
    expect([...w.mac.approvalKeys.keys()].sort()).toEqual(['approval', 'mcp.approval']);
    const agent = w.id.flows[1];
    expect(agent?.clientId).toBe('unidy-cli-agent');
    expect(agent?.scope).toBe(AGENT.scopes.join(' '));
    for (const scope of AGENT.scopes) expect(CLI.scopes).toContain(scope);
    for (const never of ['details.write', 'shares.end', 'shares.read']) expect(AGENT.scopes).not.toContain(never);
    // Its helper was restricted before anything else.
    const run = w.mac.asked.slice(w.mac.asked.lastIndexOf('hello'));
    expect(run.slice(0, 2)).toEqual(['hello', 'restrict']);

    expect((await w.unidy(['mcp', 'logout'])).out).toEqual(['The AI agents on this computer are signed out, and nothing of their sign-in is left here.']);
    expect([...w.mac.items.keys()]).toEqual(['session']);
    expect([...w.mac.approvalKeys.keys()]).toEqual(['approval']);
    expect(w.id.grants.map((g) => g.ended)).toEqual([false, true]);
  });
});

describe('who runs unidy (D7)', () => {
  function walk(command: Command, path: string[] = []): { argv: string[]; command: Command }[] {
    return [{ argv: path, command }, ...(command.subcommands ?? []).flatMap((c) => walk(c, [...path, c.name]))];
  }
  // Every command that reaches the helper today; `version` and `help` never start it. Each is run
  // with an argument and every option it takes, so it gets as far as it can.
  const withHelper = walk(commandTree())
    .filter(({ command, argv }) => command.run !== undefined && argv[0] !== 'version')
    .map(({ command, argv }) => ({
      name: argv.join(' '),
      argv: [...argv, ...(command.positionals ?? []).map(() => 'x'), ...(command.options ?? []).flatMap((o) => (o.type === 'string' ? [`--${o.name}`, 'x'] : [`--${o.name}`]))],
    }));

  it('refuses an administrator unless told, and a service account always, in every command that starts the helper', async () => {
    expect(withHelper.map(({ name }) => name)).toEqual([
      'login', 'logout', 'whoami',
      'documents list', 'documents get', 'documents add',
      'share document', 'share list', 'share end',
      'contacts list', 'contacts add', 'contacts update',
      'card list', 'card show',
      'details show', 'details update',
      'mcp', 'mcp login', 'mcp logout',
    ]);
    for (const { argv, name } of withHelper) {
      const admin = world({ ...WINDOWS, elevated: true }, { uid: undefined });
      const refused = await admin.unidy(argv);
      expect(refused.err, name).toEqual([
        'Run unidy from a terminal opened as yourself: your keychain and your sign-in belong to you. To run it as administrator anyway, add --allow-root.',
      ]);
      expect(admin.mac.asked).toEqual(['hello']);
      expect(admin.mac.closed).toBe(1);
      expect(admin.id.seen).toEqual([]);

      const service = world({ ...WINDOWS, serviceAccount: true }, { uid: undefined });
      expect((await service.unidy([...argv, '--allow-root'])).err, name).toEqual([
        'Run unidy as your own user, where your keychain and your sign-in are. A service account has none.',
      ]);
      expect(service.mac.asked).toEqual(['hello']);
    }
    const told = world({ ...WINDOWS, elevated: true }, { uid: undefined });
    expect((await told.signIn(['login', '--allow-root'])).exit).toBe(EXIT_OK);
  });

  it('closes the helper when the command ends', async () => {
    const w = world();
    await w.signIn();
    await w.unidy(['whoami']);
    expect(w.mac.opened).toBe(2);
    expect(w.mac.closed).toBe(2);
  });
});
