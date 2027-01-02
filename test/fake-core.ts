import { createHash, generateKeyPairSync, randomBytes, sign, verify, type KeyObject } from 'node:crypto';
import { HelperError } from '../src/helper/client.ts';
import type { Approver } from '../src/core/approve.ts';
import { Declined, type Change, type Committed, type Contact, type Core, type Prepared } from '../src/core/core.ts';

// Every value a tool must never pass on, hidden in what the fake core answers as real core might
// one day by mistake: the tools copy only the fields they name.
export const SECRETS = {
  password: 'hunter2-password',
  totpSecret: 'JBSWY3DPEHPK3PXP',
  pin: '4321',
  securityCode: '737',
  recoveryKit: 'kit-words-alpha-bravo',
  accessToken: 'at-secret-token',
  privateKey: 'pk-secret',
};

// What core and the approval key sign (native/PROTOCOL.md).
export function approvalMessage(nonce: Buffer, statement: string): Buffer {
  return Buffer.concat([Buffer.from('unidy-approval-1'), Buffer.from([0]), nonce, createHash('sha256').update(statement).digest()]);
}

// Core's statement key: the helper pins its public half.
export const statementKey = generateKeyPairSync('ec', { namedCurve: 'P-256' });

// A fake of core for unidy mcp: the person's data, and changes stated in core's own words, signed
// by core, and committed only with the registered approval key's signature over that statement,
// or after Approve in Unidy (A3a, A3b).
export class FakeCore implements Core {
  committed: { change: Change; file?: Buffer }[] = [];
  // Documents a test adds to the person's.
  more: { id: string; name: string; kind: string }[] = [];
  // Contacts a test adds to the person's.
  moreContacts: Contact[] = [];
  prepared = new Map<string, { change: Change; message: Buffer }>();
  phoneApproves = true;
  documentBytes = 1024 * 1024;
  // The approval key registered for the sign-in that asks.
  constructor(public approvalKey: KeyObject | undefined) {}

  statementOf(change: Change): string {
    switch (change.action) {
      case 'share':
        return change.recipient === 'joseph@example.com'
          ? 'Share “Lease 2026” with Joseph García (joseph@example.com)?'
          : `Share “Lease 2026” with ${change.recipient}, someone you have not shared with before?`;
      case 'contact.add':
        return `Add ${fullName(change)} to your contacts${spoken(change)}?`;
      case 'contact.update':
        return `Change your contact ${change.contactId}${fullName(change) === '' ? '' : ` to ${fullName(change)}`}${spoken(change)}?`;
      case 'copy':
        return `Give the AI agent on this computer a copy of ${change.documentId === 'd1' ? '“Lease 2026”' : change.documentId}?`;
      case 'document.add':
        return `Add the file “${change.fileName}” to your documents as “${change.name}” (${change.size} bytes)?`;
      case 'share.end':
        return `Stop sharing with ${change.shareId === 's7' ? 'Joseph García (joseph@example.com) your “Lease 2026”' : change.shareId}?`;
      case 'details.update':
        return `Change your details${change.name === undefined ? '' : `: name ${Object.values(change.name).join(' ')}`}${change.add.phones.length > 0 ? `, add ${change.add.phones.map((p) => p.value).join(', ')}` : ''}?`;
    }
  }

  async details() {
    return { name: 'Ana Pérez', emails: [{ value: 'ana@example.com', label: 'home', ...SECRETS }], phones: [{ value: '+34 600 000 000' }], addresses: [{ id: 'a1', value: 'Calle Mayor 1, 28013 Madrid, ES', label: 'home' }], birthDate: '1990-05-04', ...SECRETS };
  }
  async documents() {
    return [
      { id: 'd1', name: 'Lease 2026', kind: 'lease', expiresOn: '2027-01-31', ...SECRETS },
      { id: 'd2', name: 'Passport', kind: 'passport' },
      ...this.more,
    ];
  }
  async document(id: string) {
    return (await this.documents()).find((d) => d.id === id);
  }
  async documentFiles(id: string) {
    return id === 'two' ? [{ id: 'f1', name: 'Front.pdf' }, { id: 'f2', name: 'Back.pdf' }] : [{ id: 'f1', name: 'Lease 2026.pdf' }];
  }
  async documentFile(documentId: string, fileId: string) {
    const name = (await this.documentFiles(documentId)).find((f) => f.id === fileId)?.name ?? '';
    return { name: documentId === 'evil' ? '../../.ssh/authorized_keys' : name, mimeType: 'application/pdf', bytes: Buffer.from('%PDF-1.7 file') };
  }
  private copy() {
    return { name: 'Lease 2026.pdf', mimeType: 'application/pdf', bytes: Buffer.from('%PDF-1.7 copy') };
  }
  // The most contacts of one answer.
  contactsPage = 1000;
  async contacts(query: string | undefined) {
    const all = [
      { id: 'c1', name: 'Joseph García', phones: [{ value: '+34 611 111 111', label: 'mobile' }], emails: [{ value: 'joseph@example.com' }], ...SECRETS },
      { id: 'c2', name: 'Marta Soler', phones: [], emails: [] },
      ...this.moreContacts,
    ];
    const found = query === undefined ? all : all.filter((c) => c.name.toLowerCase().includes(query.toLowerCase()));
    return { contacts: found.slice(0, this.contactsPage), more: found.length > this.contactsPage };
  }
  async contact(id: string) {
    return (await this.contacts(undefined)).contacts.find((c) => c.id === id);
  }
  async cards() {
    return [{ id: 'k1', name: 'Work', phones: [{ value: '+34 622 222 222' }], emails: [{ value: 'ana@work.example' }], links: [{ value: 'https://ana.example', label: 'Website' }], ...SECRETS }];
  }
  async shares() {
    return [
      { id: 's7', document: 'Lease 2026', recipient: 'Joseph García', sharedOn: '2026-11-20', endsOn: '2026-12-20', ...SECRETS },
      { id: 's8', document: 'Passport', recipient: 'marta@example.com', sharedOn: '2026-12-01' },
    ];
  }
  async limits() {
    return { documentBytes: this.documentBytes };
  }
  async recipient(address: string) {
    return address === 'joseph@example.com'
      ? { name: 'Joseph García', address, isNew: false }
      : { name: '', address, isNew: true };
  }
  async prepare(change: Change): Promise<Prepared> {
    const id = `p${this.prepared.size + 1}`;
    const nonce = randomBytes(32);
    const statement = this.statementOf(change);
    const message = approvalMessage(nonce, statement);
    this.prepared.set(id, { change, message });
    return { id, statement, nonce, signature: sign('sha256', message, { key: statementKey.privateKey, dsaEncoding: 'ieee-p1363' }) };
  }
  async commit(id: string, approval: { signature: Buffer } | { inUnidy: true }, file?: Buffer): Promise<Committed> {
    const prepared = this.prepared.get(id);
    if (prepared === undefined) throw new Error('unknown change');
    this.prepared.delete(id);
    if ('inUnidy' in approval) {
      if (!this.phoneApproves) throw new Declined();
    } else if (this.approvalKey === undefined || !verify('sha256', prepared.message, { key: this.approvalKey, dsaEncoding: 'ieee-p1363' }, approval.signature)) {
      throw new Error('approval refused: not signed by the approval key');
    }
    this.committed.push(file === undefined ? { change: prepared.change } : { change: prepared.change, file });
    const c = prepared.change;
    switch (c.action) {
      case 'share':
        return { action: 'share', shareId: 's1' };
      case 'copy':
        return { action: 'copy', shareId: 's2', copy: this.copy() };
      case 'contact.add':
      case 'contact.update':
        return { action: c.action, contact: { id: c.action === 'contact.update' ? c.contactId : 'c9', name: fullName(c) || 'Joseph García', phones: (c.phones ?? []).map((p) => ({ ...p, ...SECRETS })), emails: c.emails ?? [] } };
      case 'document.add':
        return { action: 'document.add', document: { id: 'd9', name: c.name, kind: c.kind ?? 'other', ...SECRETS } };
      case 'share.end':
        return { action: 'share.end' };
      case 'details.update':
        return { action: 'details.update', details: { ...(await this.details()), ...(c.name === undefined ? {} : { name: Object.values(c.name).join(' ') }), phones: [{ value: '+34 600 000 000' }, ...c.add.phones] } };
    }
  }
}

type ContactChange = Extract<Change, { action: 'contact.add' | 'contact.update' }>;

function fullName(c: ContactChange): string {
  return [c.firstName, c.lastName].filter(Boolean).join(' ') || (c.company ?? '');
}

// The phones and emails a contact's statement names.
function spoken(c: ContactChange): string {
  const values = [...(c.phones ?? []), ...(c.emails ?? [])].map((v) => v.value);
  return values.length === 0 ? '' : ` with ${values.join(', ')}`;
}

// The helper's approve op, as the Swift tests hold it: refuses a statement core's pinned key did not
// sign, shows the statement as it is (`shown`), and signs with the approval key; `decline` makes the
// person cancel the dialog.
export function fakeApprover(): { approver: Approver; shown: string[]; publicKey: KeyObject; decline: () => void } {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const shown: string[] = [];
  let declining = false;
  return {
    shown,
    publicKey,
    decline: () => {
      declining = true;
    },
    approver: {
      async approve(prepared) {
        const message = approvalMessage(prepared.nonce, prepared.statement);
        if (!verify('sha256', message, { key: statementKey.publicKey, dsaEncoding: 'ieee-p1363' }, prepared.signature)) {
          throw new HelperError('untrusted');
        }
        shown.push(prepared.statement);
        if (declining) return undefined;
        return { signature: sign('sha256', message, { key: privateKey, dsaEncoding: 'ieee-p1363' }) };
      },
    },
  };
}
