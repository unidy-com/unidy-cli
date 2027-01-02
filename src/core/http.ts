import { Declined, Refused, type Approval, type Card, type Change, type Committed, type Contact, type ContactFields, type Core, type Details, type DocumentCopy, type DocumentSummary, type Labelled, type Limits, type Prepared, type Recipient, type Share } from './core.ts';

// The sign-in that carries each request: its token, and a proof by the computer's key.
export interface Requester {
  request(method: string, path: string, json?: unknown): Promise<Response>;
  upload(method: string, path: string, bytes: Uint8Array, contentType: string): Promise<Response>;
}

export interface Waiting {
  now(): number;
  sleep(ms: number): Promise<void>;
}

const API = '/cli/api';

// Core's ids: anything else (a dot, a slash) never goes into an address.
const ID = /^[A-Za-z0-9_-]{1,64}$/;

function id(value: string): string {
  if (!ID.test(value)) throw new Refused('invalid');
  return value;
}

// Unidy's core over its API for the command line, the same for unidy and for unidy mcp: what each
// may do is decided by core from its sign-in, never here. Every route is in this file.
export class HttpCore implements Core {
  constructor(
    private readonly session: Requester,
    private readonly clock: Waiting,
  ) {}

  async details(): Promise<Details> {
    return details(await this.get('/details'));
  }

  async documents(): Promise<DocumentSummary[]> {
    return list((await this.get('/documents')).documents).map(documentSummary);
  }

  async document(documentId: string): Promise<DocumentSummary | undefined> {
    if (!ID.test(documentId)) return undefined;
    const a = await this.find(`/documents/${documentId}`);
    return a === undefined ? undefined : documentSummary(a);
  }

  async documentFiles(documentId: string): Promise<{ id: string; name: string }[]> {
    return list((await this.get(`/documents/${id(documentId)}`)).files).map((f) => ({ id: string(f.id), name: string(f.name) }));
  }

  async documentFile(documentId: string, fileId: string): Promise<DocumentCopy> {
    return this.download(`/documents/${id(documentId)}/files/${id(fileId)}`);
  }

  private async download(path: string): Promise<DocumentCopy> {
    const response = await this.session.request('GET', `${API}${path}`);
    if (!response.ok) throw await refusal(response);
    return {
      name: fileName(response.headers.get('content-disposition')) ?? 'document',
      mimeType: response.headers.get('content-type')?.split(';')[0]?.trim() || 'application/octet-stream',
      bytes: Buffer.from(await response.arrayBuffer()),
    };
  }

  async contacts(query: string | undefined): Promise<{ contacts: Contact[]; more: boolean }> {
    const where = query === undefined ? '' : `?query=${encodeURIComponent(query)}`;
    const a = await this.get(`/contacts${where}`);
    return { contacts: list(a.contacts).map(contact), more: a.more === true };
  }

  async contact(contactId: string): Promise<Contact | undefined> {
    if (!ID.test(contactId)) return undefined;
    const a = await this.find(`/contacts/${contactId}`);
    return a === undefined ? undefined : contact(a);
  }

  async cards(): Promise<Card[]> {
    return list((await this.get('/cards')).cards).map(card);
  }

  async shares(): Promise<Share[]> {
    return list((await this.get('/shares')).shares).map(share);
  }

  async recipient(address: string): Promise<Recipient> {
    const a = await this.get(`/recipients?address=${encodeURIComponent(address)}`);
    return { name: string(a.name), address: string(a.address), isNew: a.is_new === true };
  }

  async limits(): Promise<Limits> {
    const a = await this.get('/limits');
    if (typeof a.document_bytes !== 'number') throw new Refused('failed');
    return { documentBytes: a.document_bytes };
  }

  async prepare(change: Change): Promise<Prepared> {
    const a = await this.answer(await this.session.request('POST', `${API}/changes`, wire(change)));
    if (typeof a.id !== 'string' || typeof a.statement !== 'string' || typeof a.nonce !== 'string' || typeof a.signature !== 'string') throw new Refused('failed');
    return { id: a.id, statement: a.statement, nonce: Buffer.from(a.nonce, 'base64'), signature: Buffer.from(a.signature, 'base64url') };
  }

  // The approval first; a document's file only once core has it and asks for the file, so a
  // file is never sent for a change the person did not approve (H6-1).
  async commit(prepared: string, approval: Approval, file?: Buffer): Promise<Committed> {
    const change = `/changes/${id(prepared)}`;
    const body = 'signature' in approval ? { signature: approval.signature.toString('base64url') } : { in_unidy: true };
    let a = await this.answer(await this.session.request('POST', `${API}${change}/commit`, body));
    // Approve in Unidy: core asks the person in the app, and says when they answered.
    const endsAt = this.clock.now() + seconds(a.expires_in, 300, 900) * 1000;
    while (a.status === 'waiting') {
      if (this.clock.now() >= endsAt) throw new Declined();
      await this.clock.sleep(seconds(a.interval, 3, 60) * 1000);
      a = await this.get(change);
    }
    if (a.status === 'file_wanted') {
      if (file === undefined) throw new Refused('failed');
      a = await this.answer(await this.session.upload('PUT', `${API}${change}/file`, file, 'application/octet-stream'));
    } else if (file !== undefined && a.status === 'done') {
      // Core finished a change that has a file without taking it: nothing to trust in that answer.
      throw new Refused('failed');
    }
    if (a.status !== 'done') throw new Declined();
    const result = object(a.result);
    // A copy's file waits for one download.
    if (result.action === 'copy') return { action: 'copy', shareId: string(result.share_id), copy: await this.download(`${change}/file`) };
    return committed(result);
  }

  private async get(path: string): Promise<Record<string, unknown>> {
    return this.answer(await this.session.request('GET', `${API}${path}`));
  }

  // One thing by its id: undefined when the person has none with it.
  private async find(path: string): Promise<Record<string, unknown> | undefined> {
    const response = await this.session.request('GET', `${API}${path}`);
    return response.status === 404 ? undefined : this.answer(response);
  }

  private async answer(response: Response): Promise<Record<string, unknown>> {
    if (!response.ok) throw await refusal(response);
    const a: unknown = await response.json().catch(() => undefined);
    if (typeof a !== 'object' || a === null || Array.isArray(a)) throw new Refused('failed');
    return a as Record<string, unknown>;
  }
}

async function refusal(response: Response): Promise<Error> {
  const a = object(await response.json().catch(() => undefined));
  if (response.status === 403 && a.error === 'declined') return new Declined();
  if (response.status === 403 && a.error === 'pin_required') return new Refused('pin');
  if (response.status === 403) return new Refused('not_allowed');
  if (response.status === 429) return new Refused('busy');
  // What core says of a value it does not take (a phone number, a file too large), in its words.
  if (response.status === 400 || response.status === 404 || response.status === 409 || response.status === 413 || response.status === 422) {
    return new Refused('invalid', typeof a.message === 'string' ? a.message : undefined);
  }
  return new Refused('failed');
}

// A change as core's API takes it.
function wire(change: Change): Record<string, unknown> {
  switch (change.action) {
    case 'share':
      return { action: 'share', document_id: change.documentId, recipient: change.recipient, ...(change.message === undefined ? {} : { message: change.message }) };
    case 'copy':
      return { action: 'copy', document_id: change.documentId };
    case 'share.end':
      return { action: 'share.end', share_id: change.shareId };
    case 'contact.add':
      return { action: 'contact.add', ...contactFields(change) };
    case 'contact.update':
      return { action: 'contact.update', contact_id: change.contactId, ...contactFields(change) };
    case 'document.add':
      return {
        action: 'document.add',
        file_name: change.fileName,
        name: change.name,
        ...(change.kind === undefined ? {} : { kind: change.kind }),
        mime_type: change.mimeType,
        sha256: change.sha256,
        size: change.size,
      };
    case 'details.update':
      return {
        action: 'details.update',
        ...(change.name === undefined ? {} : { name: change.name }),
        ...(change.birthDate === undefined ? {} : { birth_date: change.birthDate }),
        add: { ...change.add, addresses: change.add.addresses.map(({ postalCode, ...a }) => ({ ...a, ...(postalCode === undefined ? {} : { postal_code: postalCode }) })) },
        remove: change.remove,
      };
  }
}

// Only what was given: a field left out is not in the JSON sent.
function contactFields(c: ContactFields): Record<string, unknown> {
  return { first_name: c.firstName, last_name: c.lastName, company: c.company, phones: c.phones, emails: c.emails };
}

function committed(a: Record<string, unknown>): Committed {
  switch (a.action) {
    case 'share':
      return { action: 'share', shareId: string(a.share_id) };
    case 'share.end':
      return { action: 'share.end' };
    case 'contact.add':
    case 'contact.update':
      return { action: a.action, contact: contact(object(a.contact)) };
    case 'document.add':
      return { action: 'document.add', document: documentSummary(object(a.document)) };
    case 'details.update':
      return { action: 'details.update', details: details(object(a.details)) };
    default:
      throw new Refused('failed');
  }
}

// Each value is read by its name and its type: nothing else core sends is carried on.
function details(a: Record<string, unknown>): Details {
  return {
    name: string(a.name),
    emails: labelled(a.emails),
    phones: labelled(a.phones),
    addresses: labelled(a.addresses).map((l, i) => ({ id: string(list(a.addresses)[i]?.id), ...l })),
    ...(typeof a.birth_date === 'string' ? { birthDate: a.birth_date } : {}),
  };
}

function documentSummary(a: Record<string, unknown>): DocumentSummary {
  return { id: string(a.id), name: string(a.name), kind: string(a.kind), ...(typeof a.expires_on === 'string' ? { expiresOn: a.expires_on } : {}) };
}

function contact(a: Record<string, unknown>): Contact {
  return { id: string(a.id), name: string(a.name), phones: labelled(a.phones), emails: labelled(a.emails) };
}

function card(a: Record<string, unknown>): Card {
  return { id: string(a.id), name: string(a.name), phones: labelled(a.phones), emails: labelled(a.emails), links: labelled(a.links) };
}

function share(a: Record<string, unknown>): Share {
  return {
    id: string(a.id),
    document: string(a.document),
    recipient: string(a.recipient),
    sharedOn: string(a.shared_on),
    ...(typeof a.ends_on === 'string' ? { endsOn: a.ends_on } : {}),
  };
}

function labelled(value: unknown): Labelled[] {
  return list(value).map((a) => ({ value: string(a.value), ...(typeof a.label === 'string' ? { label: a.label } : {}), ...(a.as_written === true ? { asWritten: true } : {}) }));
}

function list(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? value.map(object) : [];
}

function object(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function string(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function seconds(value: unknown, fallback: number, most: number): number {
  return typeof value === 'number' && value > 0 ? Math.min(value, most) : fallback;
}

// The name of a download (RFC 6266): the UTF-8 form when given, else the plain one.
function fileName(disposition: string | null): string | undefined {
  if (disposition === null) return undefined;
  const utf8 = /filename\*\s*=\s*UTF-8''([^;]+)/i.exec(disposition)?.[1];
  if (utf8 !== undefined) {
    try {
      return decodeURIComponent(utf8.trim());
    } catch {
      return undefined;
    }
  }
  return /filename\s*=\s*"([^"]*)"/i.exec(disposition)?.[1] ?? /filename\s*=\s*([^;]+)/i.exec(disposition)?.[1]?.trim();
}
