import type { Channel } from './client.ts';
import { HelperError } from './client.ts';

export interface Hello {
  protocol: number;
  platform: string;
  keychain: boolean;
  hardwareKeys: boolean;
  presence: boolean;
  // Approves core's statements on this computer; otherwise unidy asks in the Unidy app.
  approvals: boolean;
  // The run is an administrator's (Windows) or root's (Linux).
  elevated: boolean;
  // The run is a Windows service account's, which has no keychain of a person's.
  serviceAccount: boolean;
}

// A P-256 public key as a JWK, and whether it lives in hardware (Secure Enclave or TPM).
export interface PublicKey {
  jwk: { kty: 'EC'; crv: 'P-256'; x: string; y: string };
  hardware: boolean;
}

// Short requests answer in seconds; one that asks the person (Touch ID, a password) waits for them.
const QUICK_MS = 15_000;

// What unidy asks of the computer, through the helper: the keychain, the key that binds the session,
// and the clipboard. Secrets are Buffers, zeroed once sent.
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
      approvals: a.approvals === true,
      elevated: a.elevated === true,
      serviceAccount: a.serviceAccount === true,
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

  // Limits this helper, for as long as it runs, to names under a prefix, and closes its clipboard.
  async restrict(prefix: string): Promise<void> {
    await this.channel.call('restrict', { prefix }, QUICK_MS);
  }

  // The key that approves changes on this computer, made the first time: usable only to approve
  // a statement Unidy signed, after the computer's own check of the person.
  async approvalKey(name: string): Promise<PublicKey> {
    try {
      return publicKey(await this.channel.call('approval.public', { name }, QUICK_MS));
    } catch (error) {
      if (!(error instanceof HelperError && error.code === 'not_found')) throw error;
      return publicKey(await this.channel.call('approval.create', { name }, QUICK_MS));
    }
  }

  async deleteApprovalKey(name: string): Promise<void> {
    try {
      await this.channel.call('approval.delete', { name }, QUICK_MS);
    } catch (error) {
      // No such key, or a computer that approves nothing itself.
      if (!(error instanceof HelperError && (error.code === 'not_found' || error.code === 'unavailable'))) throw error;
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
