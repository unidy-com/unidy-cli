import { createHash, createPublicKey, verify } from 'node:crypto';
import { Declined, type Change, type Committed, type Contact, type Details, type DocumentCopy, type Labelled } from '../src/core/core.ts';
import type { FakeCore } from './fake-core.ts';
import { bodyOf, Invalid } from './contract.ts';
import type { ApiRequest } from './fake-identity.ts';

// Unidy's API for the command line (`/cli/api`), as unidy expects it, over a fake core: each
// route asks for its scope, a change is prepared and committed with the approval of the key the
// sign-in registered, or after the person answers in the Unidy app; a document's file is taken
// only once its change is approved, and only the file whose digest was approved. A change's body is
// taken as the contract writes it (contract.ts): an unknown, missing or mistyped field is refused.
export class FakeApi {
  readonly calls: string[] = [];
  // What the person does in the Unidy app with a change that waits there.
  phone: 'approve' | 'deny' | 'wait' = 'approve';
  // Makes every route answer this instead.
  fails: { status: number; body: unknown } | undefined;
  private readonly changes = new Map<string, Change>();
  private readonly waiting = new Set<string>();
  // Changes approved that wait for their file.
  private readonly approved = new Map<string, { signature: Buffer } | { inUnidy: true }>();
  // Copies made, each taken once.
  private readonly copies = new Map<string, DocumentCopy>();

  constructor(readonly core: FakeCore) {}

  handle = async (r: ApiRequest): Promise<Response> => {
    this.calls.push(`${r.method} ${r.path}`);
    if (this.fails !== undefined) return json(this.fails.status, this.fails.body);
    const needs = (scope: string): Response | undefined => (r.scopes.includes(scope) ? undefined : json(403, { error: 'insufficient_scope' }));
    const [, first, id, last, file] = r.path.split('/').map(decodeURIComponent);
    const route = `${r.method} /${first}${id === undefined ? '' : '/:id'}${last === undefined ? '' : `/${last}`}${file === undefined ? '' : '/:file'}`;
    // The approval key this sign-in registered, if its computer has one.
    this.core.approvalKey = r.form.approval_key === undefined ? undefined : createPublicKey({ key: JSON.parse(r.form.approval_key) as never, format: 'jwk' });

    switch (route) {
      case 'GET /details':
        return needs('details.read') ?? json(200, details(await this.core.details()));
      case 'GET /documents':
        return needs('documents.list') ?? json(200, { documents: (await this.core.documents()).map(document) });
      case 'GET /documents/:id': {
        const found = await this.core.document(id as string);
        return needs('documents.list') ?? (found === undefined ? json(404, { error: 'not_found' }) : json(200, { ...document(found), files: await this.core.documentFiles(found.id) }));
      }
      case 'GET /documents/:id/files/:file': {
        const refused = needs('documents.read');
        if (refused !== undefined) return refused;
        if (r.clientId !== 'unidy-cli') return json(403, { error: 'not_this_client' });
        if (id === 'd3') return json(403, { error: 'pin_required' });
        return download(await this.core.documentFile(id as string, file as string));
      }
      case 'GET /contacts': {
        const { contacts, more } = await this.core.contacts(r.query.get('query') ?? undefined);
        return needs('contacts.read') ?? json(200, { contacts: contacts.map(contact), ...(more ? { more: true } : {}) });
      }
      case 'GET /contacts/:id': {
        const found = await this.core.contact(id as string);
        return needs('contacts.read') ?? (found === undefined ? json(404, { error: 'not_found' }) : json(200, contact(found)));
      }
      case 'GET /cards':
        return needs('cards.read') ?? json(200, { cards: (await this.core.cards()).map((c) => ({ ...c, links: c.links })) });
      case 'GET /shares':
        return needs('shares.read') ?? json(200, { shares: (await this.core.shares()).map((s) => ({ ...s, shared_on: s.sharedOn, ends_on: (s as { endsOn?: string }).endsOn })) });
      case 'GET /recipients': {
        const address = r.query.get('address') ?? '';
        if (!address.includes('@')) return json(422, { error: 'invalid', message: `“${address}” is not an email address.`, field: 'address' });
        const to = await this.core.recipient(address);
        return needs('documents.share') ?? json(200, { name: to.name, address: to.address, is_new: to.isNew });
      }
      case 'GET /limits':
        return json(200, { document_bytes: this.core.documentBytes });
      case 'POST /changes': {
        let change: Change;
        try {
          change = bodyOf(r.json);
        } catch (error) {
          if (error instanceof Invalid) return json(422, { error: 'invalid', message: `Unidy does not take “${error.field}” as it is.`, field: error.field });
          throw error;
        }
        const refused = needs(SCOPE[change.action]);
        if (refused !== undefined) return refused;
        const only = ONLY[change.action];
        if (only !== undefined && r.clientId !== only) return json(403, { error: 'not_this_client' });
        if (change.action === 'copy' && change.documentId === 'd3') return json(403, { error: 'pin_required' });
        if (change.action === 'document.add' && change.size > this.core.documentBytes) return json(413, { error: 'too_large', message: 'A document can be up to 1 MB.' });
        const prepared = await this.core.prepare(change);
        this.changes.set(prepared.id, change);
        return json(200, { id: prepared.id, statement: prepared.statement, nonce: prepared.nonce.toString('base64'), signature: prepared.signature.toString('base64url') });
      }
      case 'GET /changes/:id/file': {
        const copy = this.copies.get(id as string);
        this.copies.delete(id as string);
        return copy === undefined ? json(404, { error: 'not_found' }) : download(copy);
      }
      case 'PUT /changes/:id/file': {
        const change = this.changes.get(id as string);
        if (change?.action !== 'document.add') return json(404, { error: 'not_found' });
        const approval = this.approved.get(id as string);
        // Never a file for a change the person has not approved.
        if (approval === undefined) return json(409, { error: 'not_approved' });
        if (r.bytes.length !== change.size || createHash('sha256').update(r.bytes).digest('hex') !== change.sha256) return json(422, { error: 'invalid', message: 'The file is not the one that was approved.' });
        this.approved.delete(id as string);
        return this.finish(id as string, approval, r.bytes);
      }
      case 'POST /changes/:id/commit': {
        const change = this.changes.get(id as string);
        if (change === undefined) return json(404, { error: 'not_found' });
        if (r.json.in_unidy === true) {
          this.waiting.add(id as string);
          return json(202, { status: 'waiting', interval: 3, expires_in: 300 });
        }
        const approval = { signature: Buffer.from(String(r.json.signature), 'base64url') };
        const prepared = this.core.prepared.get(id as string);
        const key = this.core.approvalKey;
        if (prepared === undefined || key === undefined || !verify('sha256', prepared.message, { key, dsaEncoding: 'ieee-p1363' }, approval.signature)) {
          return json(403, { error: 'approval_refused' });
        }
        return this.approve(id as string, change, approval);
      }
      case 'GET /changes/:id': {
        if (!this.waiting.has(id as string)) return json(404, { error: 'not_found' });
        if (this.phone === 'wait') return json(200, { status: 'waiting', interval: 3 });
        this.waiting.delete(id as string);
        if (this.phone === 'deny') {
          this.changes.delete(id as string);
          return json(200, { status: 'declined' });
        }
        return this.approve(id as string, this.changes.get(id as string) as Change, { inUnidy: true });
      }
      default:
        return json(404, { error: 'not_found' });
    }
  };

  // Approved: a change with a file waits for it; any other is made now.
  private async approve(id: string, change: Change, approval: { signature: Buffer } | { inUnidy: true }): Promise<Response> {
    if (change.action === 'document.add') {
      this.approved.set(id, approval);
      return json(200, { status: 'file_wanted' });
    }
    return this.finish(id, approval);
  }

  private async finish(id: string, approval: { signature: Buffer } | { inUnidy: true }, file?: Buffer): Promise<Response> {
    this.core.phoneApproves = true;
    try {
      const done = await this.core.commit(id, approval, file);
      if (done.action === 'copy') this.copies.set(id, done.copy);
      return json(200, { status: 'done', ...(done.action === 'copy' ? { file: 'ready' } : {}), result: wire(done) });
    } catch (error) {
      return error instanceof Declined ? json(200, { status: 'declined' }) : json(403, { error: 'approval_refused' });
    }
  }
}

const SCOPE: Record<Change['action'], string> = {
  share: 'documents.share',
  copy: 'documents.read',
  'share.end': 'shares.end',
  'contact.add': 'contacts.write',
  'contact.update': 'contacts.write',
  'document.add': 'documents.add',
  'details.update': 'details.write',
};

// The changes core takes from one of the two clients only.
const ONLY: Partial<Record<Change['action'], string>> = { copy: 'unidy-cli-agent', 'details.update': 'unidy-cli' };

// Whole objects, with whatever else the fake core carries: the client must copy only what it names.
function wire(c: Committed): Record<string, unknown> {
  switch (c.action) {
    case 'share':
      return { action: 'share', share_id: c.shareId };
    case 'copy':
      return { action: 'copy', share_id: c.shareId };
    case 'share.end':
      return { action: 'share.end' };
    case 'contact.add':
    case 'contact.update':
      return { action: c.action, contact: contact(c.contact) };
    case 'document.add':
      return { action: 'document.add', document: document(c.document) };
    case 'details.update':
      return { action: 'details.update', details: details(c.details) };
  }
}

function download(copy: DocumentCopy): Response {
  return new Response(new Uint8Array(copy.bytes), { status: 200, headers: { 'content-type': copy.mimeType, 'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(copy.name)}` } });
}

function details(d: Details): Record<string, unknown> {
  return { ...d, birth_date: d.birthDate };
}

function document(d: object): Record<string, unknown> {
  return { ...d, expires_on: (d as { expiresOn?: string }).expiresOn };
}

function contact(c: Contact): Record<string, unknown> {
  const wire = (items: Labelled[]) => items.map(({ asWritten, ...rest }) => ({ ...rest, as_written: asWritten }));
  return { ...c, phones: wire(c.phones), emails: wire(c.emails) };
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}
