import { afterEach, describe, expect, it } from 'vitest';
import { HelperError, helperEnvironment, startHelper, type Channel } from '../src/helper/client.ts';
import { Helper } from '../src/helper/helper.ts';
import { checkAccount } from '../src/helper/index.ts';
import { text } from '../src/text.ts';
import { CommandError } from '../src/types.ts';
import { fakeHelper } from './fake-helper.ts';

const executable = fakeHelper();
let open: Channel[] = [];
function start(env: Record<string, string> = {}): { channel: Channel; helper: Helper } {
  const channel = startHelper(executable, env);
  open.push(channel);
  return { channel, helper: new Helper(channel) };
}
afterEach(() => {
  for (const c of open) c.close();
  open = [];
});

describe('the helper', () => {
  it('is started with no argument and only the environment it is given', async () => {
    expect(await start().channel.call('seen', {}, 5000)).toMatchObject({ args: 0, env: {} });
    expect(await start({ DISPLAY: ':0' }).channel.call('seen', {}, 5000)).toMatchObject({ args: 0, env: { DISPLAY: ':0' } });
  });

  it('is given only where the session is, never the rest of unidy\'s environment', () => {
    const env = {
      PATH: '/usr/bin',
      HOME: '/home/ana',
      UNIDY_TOKEN: 'secret',
      NODE_OPTIONS: '--require ./evil.js',
      LD_PRELOAD: '/tmp/evil.so',
      DBUS_SESSION_BUS_ADDRESS: 'unix:path=/run/user/1000/bus',
      XDG_RUNTIME_DIR: '/run/user/1000',
      DISPLAY: ':0',
      SystemRoot: 'C:\\Windows',
    };
    expect(helperEnvironment('darwin', env)).toEqual({});
    expect(helperEnvironment('linux', env)).toEqual({
      DBUS_SESSION_BUS_ADDRESS: 'unix:path=/run/user/1000/bus',
      XDG_RUNTIME_DIR: '/run/user/1000',
      DISPLAY: ':0',
    });
    expect(helperEnvironment('win32', env)).toEqual({ SystemRoot: 'C:\\Windows' });
  });

  it('refuses a service account always, and an administrator unless told', async () => {
    const hello = await start().helper.hello();
    expect(() => checkAccount(hello, false)).not.toThrow();
    expect(() => checkAccount({ ...hello, elevated: true }, false)).toThrow(new CommandError(text('account.elevated')));
    expect(() => checkAccount({ ...hello, elevated: true }, true)).not.toThrow();
    expect(() => checkAccount({ ...hello, serviceAccount: true }, true)).toThrow(new CommandError(text('account.service')));
  });

  it('says what the computer offers', async () => {
    expect(await start().helper.hello()).toEqual({ protocol: 1, platform: 'fake', keychain: true, hardwareKeys: true, presence: true, approvals: false, elevated: false, serviceAccount: false });
  });

  it('keeps and reads an item, and zeroes the secret it was given', async () => {
    const { helper } = start();
    const secret = Buffer.from('rt-1');
    await helper.setItem('session', secret, { presence: false });
    expect(secret.every((b) => b === 0)).toBe(true);
    expect((await helper.getItem('session'))?.toString()).toBe('rt-1');
  });

  it('answers undefined for an item that does not exist, and deletes one quietly', async () => {
    const { helper } = start();
    expect(await helper.getItem('none')).toBeUndefined();
    await expect(helper.deleteItem('none')).resolves.toBeUndefined();
    await expect(helper.deleteKey('none')).resolves.toBeUndefined();
  });

  it('gives a public key as a JWK and a 64-byte signature', async () => {
    const { helper } = start();
    expect(await helper.createKey('session', { presence: false })).toEqual({
      jwk: { kty: 'EC', crv: 'P-256', x: 'eA', y: 'eQ' },
      hardware: true,
    });
    expect((await helper.sign('session', Buffer.from('m'))).length).toBe(64);
  });

  it('copies a secret and zeroes it', async () => {
    const { helper } = start();
    const code = Buffer.from('123456');
    await helper.copySecret(code, 20);
    expect(code.every((b) => b === 0)).toBe(true);
  });

  it('turns an error into its code', async () => {
    const { channel } = start();
    await expect(channel.call('nothing', {}, 5000)).rejects.toEqual(new HelperError('bad_request'));
  });

  it('fails what is waiting when the helper stops, and everything after', async () => {
    const { channel } = start();
    const waiting = channel.call('slow', {}, undefined);
    await channel.call('exit', {}, 5000).catch(() => undefined);
    await expect(waiting).rejects.toEqual(new HelperError('stopped'));
    await expect(channel.call('hello', {}, 5000)).rejects.toEqual(new HelperError('stopped'));
  });

  it('gives up on a quick request that is never answered', async () => {
    const { channel } = start();
    await expect(channel.call('slow', {}, 50)).rejects.toEqual(new HelperError('failed'));
  });

  it('fails at once when the helper cannot start', async () => {
    const channel = startHelper('/nonexistent/unidy-helper');
    await expect(channel.call('hello', {}, 5000)).rejects.toEqual(new HelperError('stopped'));
  });
});
