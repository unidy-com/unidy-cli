import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { Helper, HelperError, openHelper } from '../src/helper/index.ts';
import { startHelper } from '../src/helper/client.ts';
import { restrictedHelper } from '../src/mcp/approve.ts';
import { locateHelper, packageDir, packageName, readPins } from '../src/helper/locate.ts';

// The real helper of this computer, when one is built (npm run helper:dev). It never touches the
// clipboard or asks the person: those are checked by hand (native/README.md).
const name = packageName(process.platform, process.arch);
const built = locateHelper(readPins(), name, packageDir(name)).kind === 'ok';

describe.skipIf(!built)('the real helper', () => {
  it('starts checked and says what this computer offers', async () => {
    const helper = new Helper(openHelper());
    try {
      const hello = await helper.hello();
      expect(hello.protocol).toBe(1);
      expect(hello.platform).toBe(process.platform);
    } finally {
      helper.close();
    }
  });

  it('keeps a key, signs with it and deletes it, or says the keychain is unavailable', async () => {
    const helper = new Helper(openHelper());
    const keyName = `test-${randomUUID().slice(0, 8)}`;
    try {
      if (!(await helper.hello()).keychain) {
        await expect(helper.createKey(keyName, { presence: false })).rejects.toEqual(new HelperError('unavailable'));
        return;
      }
      const key = await helper.createKey(keyName, { presence: false });
      expect(key.jwk.crv).toBe('P-256');
      expect((await helper.sign(keyName, Buffer.from('header.payload'))).length).toBe(64);
      await helper.deleteKey(keyName);
      await expect(helper.publicKey(keyName)).rejects.toEqual(new HelperError('not_found'));
    } finally {
      helper.close();
    }
  });

  it("for unidy mcp, reaches only mcp.* names and never the clipboard", async () => {
    const located = locateHelper(readPins(), name, packageDir(name));
    if (located.kind !== 'ok') throw new Error('not built');
    const channel = await restrictedHelper(startHelper(located.executable));
    try {
      await expect(channel.call('item.get', { name: 'session' }, 5000)).rejects.toEqual(new HelperError('bad_request'));
      await expect(channel.call('clipboard.copy', { value: 'eA==', clearAfterSeconds: 5 }, 5000)).rejects.toEqual(new HelperError('bad_request'));
      await expect(channel.call('restrict', { prefix: 'other.' }, 5000)).rejects.toEqual(new HelperError('bad_request'));
    } finally {
      channel.close();
    }
  });
});
