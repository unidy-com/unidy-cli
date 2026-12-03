import type { Channel } from './client.ts';
import { HelperError } from './client.ts';

export interface Hello {
  protocol: number;
  platform: string;
  keychain: boolean;
  hardwareKeys: boolean;
  presence: boolean;
}

// A P-256 public key as a JWK, and whether it lives in hardware (Secure Enclave or TPM).
export interface PublicKey {
  jwk: { kty: 'EC'; crv: 'P-256'; x: string; y: string };
  hardware: boolean;
}

// Short requests answer in seconds; one that asks the person (Touch ID, a password) waits for them.
const QUICK_MS = 15_000;

// What unidy asks of the computer, through the helper: the keychain, the key that binds the session,
// the person's own confirmation, and the clipboard. Secrets are Buffers, zeroed once sent.
export class Helper {
  constructor(private readonly channel: Channel) {}

  async hello(): Promise<Hello> {
    const a = await this.channel.call('hello', {}, QUICK_MS);
    return {
      protocol: Number(a.protocol),
      platform: String(a.platform),
      keychain: a.keychain === true,
      hardwareKeys: a.hardwareKeys === true,
      presence: a.presence === true,
    };
  }

  async setItem(name: string, value: Buffer, options: { presence: boolean }): Promise<void> {
    await this.channel.call('item.set', { name, value: consume(value), presence: options.presence }, QUICK_MS);
  }

  // undefined when there is no such item. `reason` is shown when the item asks for the person.
  async getItem(name: string, reason?: string): Promise<Buffer | undefined> {
    try {
      const a = await this.channel.call('item.get', reason === undefined ? { name } : { name, reason }, undefined);
      return Buffer.from(String(a.value), 'base64');
    } catch (error) {
      if (error instanceof HelperError && error.code === 'not_found') return undefined;
      throw error;
    }
  }

  async deleteItem(name: string): Promise<void> {
    await ignoreMissing(this.channel.call('item.delete', { name }, QUICK_MS));
  }

  async createKey(name: string, options: { presence: boolean }): Promise<PublicKey> {
    return publicKey(await this.channel.call('key.create', { name, presence: options.presence }, QUICK_MS));
  }

  async publicKey(name: string): Promise<PublicKey> {
    return publicKey(await this.channel.call('key.public', { name }, QUICK_MS));
  }

  // An ES256 signature (raw r||s, 64 bytes) of the message, by the key that never leaves the computer.
  async sign(name: string, message: Buffer, reason?: string): Promise<Buffer> {
    const params = { name, message: message.toString('base64'), ...(reason === undefined ? {} : { reason }) };
    const a = await this.channel.call('key.sign', params, reason === undefined ? QUICK_MS : undefined);
    return Buffer.from(String(a.signature), 'base64url');
  }

  async deleteKey(name: string): Promise<void> {
    await ignoreMissing(this.channel.call('key.delete', { name }, QUICK_MS));
  }

  // The computer's own check, outside any terminal or agent: true when the person confirmed.
  async confirm(reason: string): Promise<boolean> {
    try {
      await this.channel.call('presence', { reason }, undefined);
      return true;
    } catch (error) {
      if (error instanceof HelperError && error.code === 'denied') return false;
      throw error;
    }
  }

  async copySecret(value: Buffer, clearAfterSeconds: number): Promise<void> {
    await this.channel.call('clipboard.copy', { value: consume(value), clearAfterSeconds }, QUICK_MS);
  }

  close(): void {
    this.channel.close();
  }
}

// Encodes a secret for the helper and zeroes the Buffer that held it.
function consume(value: Buffer): string {
  const encoded = value.toString('base64');
  value.fill(0);
  return encoded;
}

function publicKey(a: Record<string, unknown>): PublicKey {
  if (a.kty !== 'EC' || a.crv !== 'P-256' || typeof a.x !== 'string' || typeof a.y !== 'string') {
    throw new HelperError('failed');
  }
  return { jwk: { kty: 'EC', crv: 'P-256', x: a.x, y: a.y }, hardware: a.hardware === true };
}

async function ignoreMissing(call: Promise<unknown>): Promise<void> {
  try {
    await call;
  } catch (error) {
    if (!(error instanceof HelperError && error.code === 'not_found')) throw error;
  }
}
