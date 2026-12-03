import { createHash, randomUUID } from 'node:crypto';
import type { Helper, PublicKey } from '../helper/helper.ts';

export type Jwk = PublicKey['jwk'];

export interface ProofClaims {
  method: string;
  url: string;
  nowMs: number;
  // The access token the request carries, when it carries one.
  accessToken?: string;
  // The server's nonce, when it asked for one.
  nonce?: string;
}

// A DPoP proof (RFC 9449): a short JWT, signed by the key that never leaves the computer, that
// names this one request. A token copied elsewhere is useless without the key to make these.
export async function proof(helper: Helper, keyName: string, jwk: Jwk, claims: ProofClaims): Promise<string> {
  const address = new URL(claims.url);
  const header = { typ: 'dpop+jwt', alg: 'ES256', jwk: { kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y } };
  const payload = {
    jti: randomUUID(),
    htm: claims.method,
    htu: `${address.origin}${address.pathname}`,
    iat: Math.floor(claims.nowMs / 1000),
    ...(claims.accessToken === undefined ? {} : { ath: createHash('sha256').update(claims.accessToken).digest('base64url') }),
    ...(claims.nonce === undefined ? {} : { nonce: claims.nonce }),
  };
  const signed = `${encode(header)}.${encode(payload)}`;
  const signature = await helper.sign(keyName, Buffer.from(signed));
  return `${signed}.${signature.toString('base64url')}`;
}

function encode(value: unknown): string {
  return Buffer.from(JSON.stringify(value)).toString('base64url');
}
