import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// A helper speaking the protocol from memory, for the client's tests. `reason: "decline"` makes
// the person decline; op "exit" ends it without answering; op "seen" tells what it was started with.
const SCRIPT = `
import { createInterface } from 'node:readline';
const items = new Map();
const reply = (o) => process.stdout.write(JSON.stringify(o) + '\\n');
createInterface({ input: process.stdin }).on('line', (line) => {
  const r = JSON.parse(line);
  const ok = (o = {}) => reply({ ...o, id: r.id, ok: true });
  const no = (error) => reply({ id: r.id, ok: false, error });
  switch (r.op) {
    case 'hello': return ok({ protocol: 1, platform: 'fake', keychain: true, hardwareKeys: true, presence: true });
    case 'seen': return ok({ args: process.argv.length - 2, env: Object.keys(process.env).filter((k) => !k.startsWith('__CF')) });
    case 'item.set': items.set(r.name, r.value); return ok();
    case 'item.get': return items.has(r.name) ? ok({ value: items.get(r.name) }) : no('not_found');
    case 'item.delete': return items.delete(r.name) ? ok() : no('not_found');
    case 'key.create': return ok({ kty: 'EC', crv: 'P-256', x: 'eA', y: 'eQ', hardware: true });
    case 'key.sign': return ok({ signature: Buffer.alloc(64, 7).toString('base64url') });
    case 'key.delete': return no('not_found');
    case 'presence': return r.reason === 'decline' ? no('denied') : ok();
    case 'clipboard.copy': items.set('clipboard', r.value); return ok();
    case 'slow': return;
    case 'exit': process.exit(0);
    default: return no('bad_request');
  }
});
`;

export function fakeHelper(): string {
  const dir = mkdtempSync(join(tmpdir(), 'unidy-fake-helper-'));
  const path = join(dir, 'fake-helper.mjs');
  writeFileSync(path, `#!${process.execPath}\n${SCRIPT}`);
  chmodSync(path, 0o755);
  return path;
}
