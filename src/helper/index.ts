import { text } from '../text.ts';
import { CommandError } from '../types.ts';
import { startHelper } from './client.ts';
import { Helper } from './helper.ts';
import { locateHelper, packageDir, packageName, readPins } from './locate.ts';

export { Helper } from './helper.ts';
export { HelperError } from './client.ts';

// Starts the checked helper for this computer, or says why unidy cannot.
export function openHelper(platform: string = process.platform, arch: string = process.arch): Helper {
  const name = packageName(platform, arch);
  const located = locateHelper(readPins(), name, packageDir(name));
  if (located.kind === 'missing') throw new CommandError(text('helper.missing', { platform: `${platform}-${arch}` }));
  if (located.kind === 'mismatch') throw new CommandError(text('helper.mismatch', { file: located.file }));
  return new Helper(startHelper(located.executable));
}
