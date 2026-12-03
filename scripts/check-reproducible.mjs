// Fails unless two clean builds of the same commit give the same tarball, byte for byte.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const work = mkdtempSync(join(tmpdir(), 'unidy-repro-'));
try {
  const hashes = [1, 2].map((n) => {
    execFileSync('npm', ['run', 'build'], { stdio: 'ignore' });
    const [{ filename }] = JSON.parse(
      execFileSync('npm', ['pack', '--json', '--pack-destination', work], { encoding: 'utf8' }),
    );
    const hash = createHash('sha256').update(readFileSync(join(work, filename))).digest('hex');
    rmSync(join(work, filename));
    console.log(`build ${n}: ${hash}`);
    return hash;
  });
  if (hashes[0] !== hashes[1]) {
    console.error('The two builds differ.');
    process.exitCode = 1;
  }
} finally {
  rmSync(work, { recursive: true, force: true });
}
