import { HelperError } from '../helper/client.ts';
import type { Helper } from '../helper/helper.ts';
import type { Jwk } from './dpop.ts';
import type { Profile } from './profile.ts';

// A sign-in as this computer keeps it: in the system's keychain, never in a file.
export interface Kept {
  // The name of the key the tokens are bound to; a new sign-in makes a new one.
  key: string;
  jwk: Jwk;
  hardware: boolean;
  refreshToken: string;
  // The current access token, when it fits beside the rest.
  accessToken?: string;
  accessExpiresAtMs?: number;
}

// The approval key's name within a sign-in's names.
export function approvalName(profile: Profile): string {
  return `${profile.prefix}approval`;
}

export function itemName(profile: Profile): string {
  return `${profile.prefix}session`;
}

export async function load(helper: Helper, profile: Profile): Promise<Kept | undefined> {
  const raw = await helper.getItem(itemName(profile));
  if (raw === undefined) return undefined;
  try {
    const kept = JSON.parse(raw.toString('utf8')) as Partial<Kept>;
    if (typeof kept.key !== 'string' || typeof kept.refreshToken !== 'string' || typeof kept.jwk !== 'object' || kept.jwk === null) return undefined;
    return kept as Kept;
  } catch {
    return undefined;
  } finally {
    raw.fill(0);
  }
}

export async function save(helper: Helper, profile: Profile, kept: Kept): Promise<void> {
  try {
    await helper.setItem(itemName(profile), Buffer.from(JSON.stringify(kept)), { presence: false });
  } catch (error) {
    // A keychain with a small limit per item (Windows) keeps what the session needs; the access
    // token is then asked for again when wanted.
    if (!(error instanceof HelperError && error.code === 'bad_request') || kept.accessToken === undefined) throw error;
    const { accessToken: _dropped, accessExpiresAtMs: _expiry, ...needed } = kept;
    await helper.setItem(itemName(profile), Buffer.from(JSON.stringify(needed)), { presence: false });
  }
}

// Removes the sign-in, its key and its approval key from this computer: nothing of it stays.
export async function forget(helper: Helper, profile: Profile, kept: Kept | undefined): Promise<void> {
  await helper.deleteItem(itemName(profile));
  if (kept !== undefined) await helper.deleteKey(kept.key);
  await helper.deleteApprovalKey(approvalName(profile));
}
