import { createHash } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { extname, join, resolve } from 'node:path';
import { makeChange } from '../change.ts';
import type { Core, DocumentSummary } from '../core/core.ts';
import { one } from '../input.ts';
import { extensionOf, localFiles, mimeType } from '../mcp/files.ts';
import { pick } from '../pick.ts';
import { plain } from '../plain.ts';
import { table } from '../table.ts';
import { text } from '../text.ts';
import { CommandError, type Context, type Input, type Result } from '../types.ts';
import { coreOf } from './core.ts';

export function documentData(d: DocumentSummary) {
  return { id: d.id, name: d.name, kind: d.kind, ...(d.expiresOn === undefined ? {} : { expires_on: d.expiresOn }) };
}

export async function pickDocument(core: Core, typed: string): Promise<DocumentSummary> {
  return pick(await core.documents(), typed, (d) => d.name, 'document');
}

export async function documentsList(ctx: Context): Promise<Result> {
  const documents = await (await coreOf(ctx)).documents();
  if (documents.length === 0) return { lines: [text('documents.none')], data: { documents: [] } };
  const head = [text('label.name'), text('col.kind'), text('col.expires'), text('col.id')];
  return {
    lines: table([head, ...documents.map((d) => [plain(d.name, 80), plain(d.kind, 40), plain(d.expiresOn ?? '', 20), plain(d.id, 64)])]),
    data: { documents: documents.map(documentData) },
  };
}

// Saves the document's files in the folder unidy runs in, never over a file that is there.
export async function documentsGet(ctx: Context, input: Input): Promise<Result> {
  const core = await coreOf(ctx);
  const document = await pickDocument(core, input.positionals[0] as string);
  const saved: string[] = [];
  for (const { id } of await core.documentFiles(document.id)) {
    const file = await core.documentFile(document.id, id);
    saved.push(await save(ctx.cwd, fileName(file.name, file.mimeType), file.bytes));
  }
  const name = plain(document.name, 80);
  if (saved.length === 0) throw new CommandError(text('documents.empty', { name }));
  return { lines: saved.map((file) => text('documents.saved', { name, file })), data: { document: documentData(document), files: saved.map((file) => join(ctx.cwd, file)) } };
}

export async function documentsAdd(ctx: Context, input: Input): Promise<Result> {
  const core = await coreOf(ctx);
  const path = resolve(ctx.cwd, input.positionals[0] as string);
  const limit = (await core.limits()).documentBytes;
  const file = await localFiles(() => Promise.resolve(limit)).read(path);
  if (file === undefined) throw new CommandError(text('documents.noFile', { path, megabytes: Math.floor(limit / (1024 * 1024)) }));
  const name = one(input, 'name') ?? (file.name.slice(0, file.name.length - extname(file.name).length) || file.name);
  const kind = one(input, 'kind');
  const done = await makeChange(
    ctx,
    input,
    core,
    {
      action: 'document.add',
      fileName: file.name,
      name,
      ...(kind === undefined ? {} : { kind }),
      mimeType: mimeType(file.name),
      sha256: createHash('sha256').update(file.bytes).digest('hex'),
      size: file.bytes.length,
    },
    file.bytes,
  );
  if (done.action !== 'document.add') throw new CommandError(text('api.failed'));
  return { lines: [text('documents.added', { name: plain(done.document.name, 80) })], data: { document: documentData(done.document) } };
}

// Names Windows keeps for its devices, with any extension: a file can never be called that.
const DEVICE = /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³]|conin\$|conout\$)(\..*)?$/i;

// A name Unidy gave, as a file's name in one folder: no path, no control character, no name of a
// device, nothing a system would strip at its end; and the extension of the type Unidy says it is.
export function fileName(name: string, mimeType: string): string {
  let safe = plain(name, 200)
    .replace(/[\\/:*?"<>|]/g, ' ')
    .replace(/^[.\s]+/, '')
    .replace(/[.\s]+$/, '');
  const ext = extensionOf(mimeType);
  if (ext !== undefined) {
    const own = extname(safe);
    safe = `${(own === '' ? safe : safe.slice(0, -own.length)).replace(/[.\s]+$/, '') || 'document'}.${ext}`;
  }
  if (safe === '') return 'document';
  return DEVICE.test(safe) ? `document ${safe}` : safe;
}

async function save(folder: string, name: string, bytes: Buffer): Promise<string> {
  const ext = extname(name);
  const stem = name.slice(0, name.length - ext.length);
  for (let n = 1; n < 100; n++) {
    const candidate = n === 1 ? name : `${stem} (${n})${ext}`;
    try {
      await writeFile(join(folder, candidate), bytes, { flag: 'wx', mode: 0o600 });
      return candidate;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw new CommandError(text('documents.notSaved', { folder }));
    }
  }
  throw new CommandError(text('documents.notSaved', { folder }));
}
