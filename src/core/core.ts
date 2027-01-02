// What unidy and unidy mcp ask of Unidy's core, each on its own sign-in. Core enforces the
// person's permissions, and refuses every secret to both (A1); these types are what the commands
// and the tools read from its answers, each copying only the fields it names.
//
// A change is prepared, then committed with the person's approval (A3a, A3b): core answers a
// statement of the change in the person's language ("Share Passport with …?"), a nonce, and its own
// signature over both. The helper checks that signature against core's key pinned in its signed
// bundle, shows the statement word for word in the computer's own dialog, and its approval key
// signs the same message; core commits only with that signature from the key registered for this
// sign-in. Without such a dialog, the person approves in the Unidy app, which shows core's words.

export interface Labelled {
  value: string;
  label?: string;
  // Only on a contact's: kept exactly as the person's phone writes it, so never a checked one.
  asWritten?: true;
}

export interface Details {
  name: string;
  emails: Labelled[];
  phones: Labelled[];
  addresses: Labelled[];
  birthDate?: string;
}

export interface DocumentSummary {
  id: string;
  name: string;
  kind: string;
  expiresOn?: string;
}

export interface DocumentCopy {
  name: string;
  mimeType: string;
  bytes: Buffer;
}

export interface Contact {
  id: string;
  name: string;
  phones: Labelled[];
  emails: Labelled[];
}

export interface Card {
  id: string;
  name: string;
  phones: Labelled[];
  emails: Labelled[];
  links: Labelled[];
}

// A copy shared with someone, while it still opens.
export interface Share {
  id: string;
  document: string;
  recipient: string;
  sharedOn: string;
  endsOn?: string;
}

export interface Recipient {
  name: string;
  address: string;
  // Never shared with before: the approval says so (A4).
  isNew: boolean;
}

export interface Limits {
  // The largest file a document can be.
  documentBytes: number;
}

export type Change =
  | { action: 'share'; documentId: string; recipient: string; message?: string }
  | { action: 'share.end'; shareId: string }
  | { action: 'contact.add'; name: string; phones: string[]; emails: string[] }
  | { action: 'contact.update'; contactId: string; name: string; phones: string[]; emails: string[] }
  // `fileName` is the real file's own name, after any link is followed: what the person sees first.
  | { action: 'document.add'; fileName: string; name: string; kind?: string; mimeType: string; sha256: string; size: number }
  | {
      action: 'details.update';
      name?: string;
      birthDate?: string;
      add: { phones: string[]; emails: string[]; addresses: string[] };
      remove: { phones: string[]; emails: string[]; addresses: string[] };
    };

export interface Prepared {
  id: string;
  // Core's words for the change: what the person sees and approves, nothing written by unidy.
  statement: string;
  nonce: Buffer;
  // Core's ES256 signature over "unidy-approval-1", a zero byte, the nonce and the statement's
  // SHA-256 (native/PROTOCOL.md).
  signature: Buffer;
}

export type Approval = { signature: Buffer } | { inUnidy: true };

export type Committed =
  | { action: 'share'; shareId: string }
  | { action: 'share.end' }
  | { action: 'contact.add' | 'contact.update'; contact: Contact }
  | { action: 'document.add'; document: DocumentSummary }
  | { action: 'details.update'; details: Details };

// The person declined, in the dialog or in the Unidy app, or the approval expired.
export class Declined extends Error {}

// Core answered no. `message` is core's own sentence for the person, when it gave one.
export class Refused extends Error {
  constructor(
    readonly reason: 'pin' | 'not_allowed' | 'busy' | 'invalid' | 'failed',
    readonly detail?: string,
  ) {
    super(`unidy: ${reason}`);
  }
}

export interface Core {
  details(): Promise<Details>;
  documents(): Promise<DocumentSummary[]>;
  document(id: string): Promise<DocumentSummary | undefined>;
  documentCopy(id: string): Promise<DocumentCopy>;
  contacts(query: string | undefined): Promise<Contact[]>;
  contact(id: string): Promise<Contact | undefined>;
  cards(): Promise<Card[]>;
  shares(): Promise<Share[]>;
  recipient(address: string): Promise<Recipient>;
  limits(): Promise<Limits>;
  prepare(change: Change): Promise<Prepared>;
  // Commits a prepared change; a document's file goes with its commit. Throws Declined.
  commit(prepared: string, approval: Approval, file?: Buffer): Promise<Committed>;
}
