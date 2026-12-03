import { HelperError, type Channel } from '../helper/client.ts';
import type { Keychain } from '../session/keychain.ts';

const QUICK_MS = 15_000;

// The agents' own sign-in in the keychain, through a helper already restricted to `mcp.` names:
// its session item and signatures by its key, and no other op of the helper.
export function agentKeychain(restricted: Channel): Keychain {
  const missing = (error: unknown): boolean => error instanceof HelperError && error.code === 'not_found';
  return {
    async getItem(name) {
      try {
        return Buffer.from(String((await restricted.call('item.get', { name }, QUICK_MS)).value), 'base64');
      } catch (error) {
        if (missing(error)) return undefined;
        throw error;
      }
    },
    async setItem(name, value, options) {
      const encoded = value.toString('base64');
      value.fill(0);
      await restricted.call('item.set', { name, value: encoded, presence: options.presence }, QUICK_MS);
    },
    async deleteItem(name) {
      await restricted.call('item.delete', { name }, QUICK_MS).catch((error: unknown) => {
        if (!missing(error)) throw error;
      });
    },
    async sign(name, message) {
      return Buffer.from(String((await restricted.call('key.sign', { name, message: message.toString('base64') }, QUICK_MS)).signature), 'base64url');
    },
    async deleteKey(name) {
      await restricted.call('key.delete', { name }, QUICK_MS).catch((error: unknown) => {
        if (!missing(error)) throw error;
      });
    },
    async deleteApprovalKey(name) {
      await restricted.call('approval.delete', { name }, QUICK_MS).catch((error: unknown) => {
        // No such key, or a computer that approves nothing itself.
        if (!(missing(error) || (error instanceof HelperError && error.code === 'unavailable'))) throw error;
      });
    },
  };
}
