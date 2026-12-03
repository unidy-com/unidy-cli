import { createPublicKey, generateKeyPairSync, sign, type KeyObject } from 'node:crypto';
import { HelperError, type Channel } from '../src/helper/client.ts';
import { Helper } from '../src/helper/helper.ts';

export interface Computer {
  platform: string;
  keychain: boolean;
  hardwareKeys: boolean;
  approvals: boolean;
  elevated: boolean;
  serviceAccount: boolean;
  // The chip is there, and will not make the key: the key is made in software.
  chipRefuses?: boolean;
}

export const MAC: Computer = { platform: 'darwin', keychain: true, hardwareKeys: true, approvals: true, elevated: false, serviceAccount: false };
export const LINUX: Computer = { platform: 'linux', keychain: true, hardwareKeys: false, approvals: false, elevated: false, serviceAccount: false };
export const WINDOWS: Computer = { platform: 'win32', keychain: true, hardwareKeys: true, approvals: false, elevated: false, serviceAccount: false };

// A computer's keychain and keys in memory, answering the helper's protocol with real P-256
// signatures. It outlives each `open()`, as a keychain outlives each run of unidy.
export class MemoryComputer {
  readonly items = new Map<string, string>();
  readonly keys = new Map<string, KeyObject>();
  readonly approvalKeys = new Map<string, KeyObject>();
  // Every op asked, in order, across runs.
  readonly asked: string[] = [];
  opened = 0;
  closed = 0;

  constructor(readonly computer: Computer = MAC) {}

  open = (): Helper => {
    this.opened++;
    let prefix: string | undefined;
    const channel: Channel = {
      call: async (op, params) => {
        this.asked.push(op);
        const name = typeof params.name === 'string' ? params.name : '';
        if (name !== '' && prefix !== undefined && !name.startsWith(prefix)) throw new HelperError('bad_request');
        switch (op) {
          case 'hello':
            return { protocol: 1, presence: false, ...this.computer, chipRefuses: undefined };
          case 'restrict':
            prefix = String(params.prefix);
            return {};
          case 'item.set':
            if (!this.computer.keychain) throw new HelperError('unavailable');
            this.items.set(name, String(params.value));
            return {};
          case 'item.get': {
            const value = this.items.get(name);
            if (value === undefined) throw new HelperError('not_found');
            return { value };
          }
          case 'item.delete':
            if (!this.items.delete(name)) throw new HelperError('not_found');
            return {};
          case 'key.create': {
            if (this.keys.has(name)) throw new HelperError('exists');
            const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
            this.keys.set(name, privateKey);
            return { ...jwkOf(privateKey), hardware: this.computer.hardwareKeys && this.computer.chipRefuses !== true };
          }
          case 'key.sign': {
            const key = this.keys.get(name);
            if (key === undefined) throw new HelperError('not_found');
            const signature = sign('sha256', Buffer.from(String(params.message), 'base64'), { key, dsaEncoding: 'ieee-p1363' });
            return { signature: signature.toString('base64url') };
          }
          case 'key.delete':
            if (!this.keys.delete(name)) throw new HelperError('not_found');
            return {};
          case 'approval.public': {
            if (!this.computer.approvals) throw new HelperError('unavailable');
            const key = this.approvalKeys.get(name);
            if (key === undefined) throw new HelperError('not_found');
            return { ...jwkOf(key), hardware: true };
          }
          case 'approval.create': {
            if (!this.computer.approvals) throw new HelperError('unavailable');
            const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
            this.approvalKeys.set(name, privateKey);
            return { ...jwkOf(privateKey), hardware: true };
          }
          case 'approval.delete':
            if (!this.computer.approvals) throw new HelperError('unavailable');
            if (!this.approvalKeys.delete(name)) throw new HelperError('not_found');
            return {};
          default:
            throw new HelperError('bad_request');
        }
      },
      close: () => {
        this.closed++;
      },
    };
    return new Helper(channel);
  };

  // What the keychain holds of a sign-in, as kept.
  kept(item = 'session'): Record<string, unknown> | undefined {
    const value = this.items.get(item);
    return value === undefined ? undefined : (JSON.parse(Buffer.from(value, 'base64').toString('utf8')) as Record<string, unknown>);
  }
}

export function jwkOf(key: KeyObject): { kty: 'EC'; crv: 'P-256'; x: string; y: string } {
  const jwk = createPublicKey(key).export({ format: 'jwk' });
  return { kty: 'EC', crv: 'P-256', x: String(jwk.x), y: String(jwk.y) };
}
