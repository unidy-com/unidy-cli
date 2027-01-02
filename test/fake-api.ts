import { createHash, createPublicKey, verify } from 'node:crypto';
import { Declined, type Change, type Committed, type Contact, type Labelled } from '../src/core/core.ts';
import type { FakeCore } from './fake-core.ts';
import type { ApiRequest } from './fake-identity.ts';

// Unidy's API for the command line (`/cli/api`), as unidy expects it, over a fake core: each
// route asks for its scope, a change is prepared and committed with the approval of the key the
// sign-in registered, or after the person answers in the Unidy app; a document's file is taken
// only once its change is approved, and only the file whose digest was approved.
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

  constructor(readonly core: FakeCore) {}

  handle = async (r: ApiRequest): Promise<Response> => {
    this.calls.push(`${r.method} ${r.path}`);
    if (this.fails !== undefined) return json(this.fails.status, this.fails.body);
    const needs = (scope: string): Response | undefined => (r.scopes.includes(scope) ? undefined : json(403, { error: 'insufficient_scope' }));
    const [, first, id, last] = r.path.split('/').map(decodeURIComponent);
    const route = `${r.method} /${first}${id === undefined ? '' : '/:id'}${last === undefined ? '' : `/${last}`}`;
    // The approval key this sign-in registered, if its computer has one.
    this.core.approvalKey = r.form.approval_key === undefined ? undefined : createPublicKey({ key: JSON.parse(r.form.approval_key) as never, format: 'jwk' });

    switch (route) {
      case 'GET /details':
        return needs('details.read') ?? json(200, details(await this.core.details()));
      case 'GET /documents':
        return needs('documents.list') ?? json(200, { documents: (await this.core.documents()).map(document) });
      case 'GET /documents/:id': {
        const found = await this.core.document(id as string);
        return needs('documents.list') ?? (found === undefined ? json(404, { error: 'not_found' }) : json(200, document(found)));
      }
      case 'POST /documents/:id/copies': {
        const refused = needs('documents.read');
        if (refused !== undefined) return refused;
        if (id === 'd3') return json(403, { error: 'pin_required' });
        const copy = await this.core.documentCopy();
        const name = id === 'evil' ? '../../.ssh/authorized_keys' : copy.name;
        return new Response(new Uint8Array(copy.bytes), { status: 200, headers: { 'content-type': copy.mimeType, 'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(name)}` } });
      }
      case 'GET /contacts':
        return needs('contacts.read') ?? json(200, { contacts: (await this.core.contacts(r.query.get('query') ?? undefined)).map(contact) });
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
        if (!address.includes('@') && !/^[a-z0-9.]+$/.test(address)) return json(422, { error: 'invalid', message: `Unidy knows no one at “${address}”. Give an email address or a Unidy ID.` });
        const to = await this.core.recipient(address);
        return needs('documents.share') ?? json(200, { name: to.name, address: to.address, is_new: to.isNew });
      }
      case 'GET /limits':
        return json(200, { document_bytes: this.core.documentBytes });
      case 'POST /changes': {
        const change = unwire(r.json);
        const refused = needs(SCOPE[change.action]);
        if (refused !== undefined) return refused;
        if (change.action === 'document.add' && change.size > this.core.documentBytes) return json(413, { error: 'too_large', message: 'A document can be up to 1 MB.' });
        const prepared = await this.core.prepare(change);
        this.changes.set(prepared.id, change);
        return json(200, { id: prepared.id, statement: prepared.statement, nonce: prepared.nonce.toString('base64'), signature: prepared.signature.toString('base64url') });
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
      return json(200, { status: 'done', result: wire(await this.core.commit(id, approval, file)) });
    } catch (error) {
      return error instanceof Declined ? json(200, { status: 'declined' }) : json(403, { error: 'approval_refused' });
    }
  }
}

const SCOPE: Record<Change['action'], string> = {
  share: 'documents.share',
  'share.end': 'shares.end',
  'contact.add': 'contacts.write',
  'contact.update': 'contacts.write',
  'document.add': 'documents.add',
  'details.update': 'details.write',
};

function unwire(a: Record<string, unknown>): Change {
  const strings = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : []);
  const lists = (v: unknown) => {
    const o = (v ?? {}) as Record<string, unknown>;
    return { phones: strings(o.phones), emails: strings(o.emails), addresses: strings(o.addresses) };
  };
  switch (a.action) {
    case 'share':
      return { action: 'share', documentId: String(a.document_id), recipient: String(a.recipient), ...(a.message === undefined ? {} : { message: String(a.message) }) };
    case 'share.end':
      return { action: 'share.end', shareId: String(a.share_id) };
    case 'contact.add':
      return { action: 'contact.add', name: String(a.name), phones: strings(a.phones), emails: strings(a.emails) };
    case 'contact.update':
      return { action: 'contact.update', contactId: String(a.contact_id), name: String(a.name), phones: strings(a.phones), emails: strings(a.emails) };
    case 'document.add':
      return { action: 'document.add', fileName: String(a.file_name), name: String(a.name), ...(a.kind === undefined ? {} : { kind: String(a.kind) }), mimeType: String(a.mime_type), sha256: String(a.sha256), size: Number(a.size) };
    case 'details.update':
      return { action: 'details.update', ...(a.name === undefined ? {} : { name: String(a.name) }), ...(a.birth_date === undefined ? {} : { birthDate: String(a.birth_date) }), add: lists(a.add), remove: lists(a.remove) };
    default:
      throw new Error('unknown change');
  }
}

// Whole objects, with whatever else the fake core carries: the client must copy only what it names.
function wire(c: Committed): Record<string, unknown> {
  switch (c.action) {
    case 'share':
      return { action: 'share', share_id: c.shareId };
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

function details(d: { name: string; emails: Labelled[]; phones: Labelled[]; addresses: Labelled[]; birthDate?: string }): Record<string, unknown> {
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
