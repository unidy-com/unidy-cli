import { createHash } from 'node:crypto';
import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { locateHelper, type Pins } from '../src/helper/locate.ts';

const NAME = '@unidy/cli-darwin-arm64';
const EXE = 'unidy-helper.app/Contents/MacOS/unidy-helper';
const PLIST = 'unidy-helper.app/Contents/Info.plist';

function installed(): { dir: string; pins: Pins } {
  const dir = mkdtempSync(join(tmpdir(), 'unidy-locate-'));
  mkdirSync(join(dir, 'unidy-helper.app/Contents/MacOS'), { recursive: true });
  const files: Record<string, string> = { [EXE]: 'binary', [PLIST]: '<plist/>' };
  for (const [file, body] of Object.entries(files)) writeFileSync(join(dir, file), body, { mode: 0o755 });
  writeFileSync(join(dir, 'package.json'), '{}');
  writeFileSync(join(dir, 'README.md'), '#');
  const sha = (s: string) => createHash('sha256').update(s).digest('hex');
  return { dir, pins: { [NAME]: { executable: EXE, files: { [EXE]: sha('binary'), [PLIST]: sha('<plist/>') } } } };
}

describe('finding the helper', () => {
  it('runs the helper when every file matches its pin', () => {
    const { dir, pins } = installed();
    expect(locateHelper(pins, NAME, dir)).toEqual({ kind: 'ok', executable: join(dir, EXE) });
  });

  it('is missing without a pin for this computer, or without the package', () => {
    const { dir, pins } = installed();
    expect(locateHelper(pins, '@unidy/cli-freebsd-x64', dir)).toEqual({ kind: 'missing' });
    expect(locateHelper(pins, NAME, undefined)).toEqual({ kind: 'missing' });
  });

  it('refuses a changed file', () => {
    const { dir, pins } = installed();
    writeFileSync(join(dir, PLIST), '<plist>changed</plist>');
    expect(locateHelper(pins, NAME, dir)).toEqual({ kind: 'mismatch', file: PLIST });
  });

  it('refuses a file that was added', () => {
    const { dir, pins } = installed();
    writeFileSync(join(dir, 'unidy-helper.app/Contents/MacOS/libinject.dylib'), 'x');
    expect(locateHelper(pins, NAME, dir)).toEqual({ kind: 'mismatch', file: 'unidy-helper.app/Contents/MacOS/libinject.dylib' });
  });

  it('refuses a missing file', () => {
    const { pins } = installed();
    const { dir } = installed();
    const extra = { [NAME]: { ...pins[NAME]!, files: { ...pins[NAME]!.files, 'unidy-helper.app/Contents/embedded.provisionprofile': 'aa' } } };
    expect(locateHelper(extra, NAME, dir)).toEqual({ kind: 'mismatch', file: 'unidy-helper.app/Contents/embedded.provisionprofile' });
  });

  it.skipIf(process.platform === 'win32')('refuses a file others can write', () => {
    const { dir, pins } = installed();
    chmodSync(join(dir, EXE), 0o775);
    expect(locateHelper(pins, NAME, dir)).toEqual({ kind: 'mismatch', file: EXE });
  });

  it('refuses a pin whose executable is not among its files', () => {
    const { dir, pins } = installed();
    const wrong = { [NAME]: { ...pins[NAME]!, executable: 'other' } };
    expect(locateHelper(wrong, NAME, dir)).toEqual({ kind: 'mismatch', file: 'other' });
  });
});
