import { makeChange } from '../change.ts';
import type { Share } from '../core/core.ts';
import { one } from '../input.ts';
import { pick } from '../pick.ts';
import { plain } from '../plain.ts';
import { table } from '../table.ts';
import { text } from '../text.ts';
import { CommandError, UsageError, type Context, type Input, type Result } from '../types.ts';
import { coreOf } from './core.ts';
import { pickDocument } from './documents.ts';

function shareData(s: Share) {
  return { id: s.id, document: s.document, recipient: s.recipient, shared_on: s.sharedOn, ...(s.endsOn === undefined ? {} : { ends_on: s.endsOn }) };
}

export async function shareDocument(ctx: Context, input: Input): Promise<Result> {
  const person = one(input, 'with');
  if (person === undefined) throw new UsageError(text('usage.needsOption', { command: 'unidy share document', option: '--with', summary: text('opt.with') }));
  const core = await coreOf(ctx);
  const document = await pickDocument(core, input.positionals[0] as string);
  const to = await core.recipient(person);
  const message = one(input, 'message');
  const done = await makeChange(ctx, input, core, { action: 'share', documentId: document.id, recipient: to.address, ...(message === undefined ? {} : { message }) });
  if (done.action !== 'share') throw new CommandError(text('api.failed'));
  return {
    lines: [text('share.done', { document: plain(document.name, 80), recipient: plain(to.name || to.address, 80) })],
    data: { share: { id: done.shareId, document: document.name, recipient: to.address } },
  };
}

export async function shareList(ctx: Context): Promise<Result> {
  const shares = await (await coreOf(ctx)).shares();
  if (shares.length === 0) return { lines: [text('share.none')], data: { shares: [] } };
  const head = [text('col.document'), text('col.with'), text('col.shared'), text('col.ends'), text('col.id')];
  return {
    lines: table([head, ...shares.map((s) => [plain(s.document, 80), plain(s.recipient, 80), plain(s.sharedOn, 20), plain(s.endsOn ?? '', 20), plain(s.id, 64)])]),
    data: { shares: shares.map(shareData) },
  };
}

export async function shareEnd(ctx: Context, input: Input): Promise<Result> {
  const core = await coreOf(ctx);
  const share = pick(await core.shares(), input.positionals[0] as string, (s) => `${s.document} ${s.recipient}`, 'share');
  const done = await makeChange(ctx, input, core, { action: 'share.end', shareId: share.id });
  if (done.action !== 'share.end') throw new CommandError(text('api.failed'));
  return { lines: [text('share.ended', { document: plain(share.document, 80), recipient: plain(share.recipient, 80) })], data: { ended: shareData(share) } };
}
