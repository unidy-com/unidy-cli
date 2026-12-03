// For development: a statement key that stands in for core's, so the helper's approve op can be
// tried by hand (native/README.md, "Checked by hand").
//
//   node scripts/statement-dev.mjs key                  prints the public key, for UNIDY_STATEMENT_KEYS
//   node scripts/statement-dev.mjs approve "<statement>"  prints an approve request signed by it
//
// The private key stays in native/.dev/statement.pem, which git ignores.
import { createHash, createPrivateKey, generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = fileURLToPath(new URL('../native/.dev', import.meta.url));
const file = join(dir, 'statement.pem');
if (!existsSync(file)) {
  mkdirSync(dir, { recursive: true });
  const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  writeFileSync(file, privateKey.export({ format: 'pem', type: 'pkcs8' }), { mode: 0o600 });
}
const key = createPrivateKey(readFileSync(file));
const [command, statement] = process.argv.slice(2);
if (command === 'key') {
  const jwk = key.export({ format: 'jwk' });
  console.log(Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x, 'base64url'), Buffer.from(jwk.y, 'base64url')]).toString('base64'));
} else if (command === 'approve' && statement) {
  const nonce = randomBytes(32);
  const message = Buffer.concat([Buffer.from('unidy-approval-1'), Buffer.from([0]), nonce, createHash('sha256').update(statement).digest()]);
  const signature = sign('sha256', message, { key, dsaEncoding: 'ieee-p1363' }).toString('base64url');
  console.log(JSON.stringify({ id: 2, op: 'approve', name: 'check', statement, nonce: nonce.toString('base64'), signature }));
} else {
  console.error('Usage: node scripts/statement-dev.mjs key | approve "<statement>"');
  process.exitCode = 2;
}
