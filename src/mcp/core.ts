// What the AI tools ask of Unidy's core, on unidy mcp's own narrower sign-in. Core enforces the
// person's permissions and refuses every secret to this client (A1); these types are what the
// tools read from its answers, and the tools copy only the fields they name.
//
// A change is prepared, then committed with the person's approval (A3a, A3b): core answers a
// statement of the change in the person's language ("Share Passport with …?"), a nonce, and its own
// signature over both. The helper checks that signature against core's key pinned in its signed
// bundle, shows the statement word for word in Touch ID or Windows Hello, and its approval key signs
// the same message; core commits only with that signature from the key registered for this
// sign-in. Without such a dialog, the person approves in the Unidy app, which shows core's words.
//
// The routes and shapes come with the contract; until then tests use a fake core.

export interface Labelled {
  value: string;
  label?: string;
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
}

export interface Recipient {
  name: string;
  address: string;
  // Never shared with before: the approval says so (A4).
  isNew: boolean;
}

export type Change =
  | { action: 'share'; documentId: string; recipient: string; message?: string }
  | { action: 'contact.add'; name: string; phones: string[]; emails: string[] }
  | { action: 'contact.update'; contactId: string; name: string; phones: string[]; emails: string[] }
  | { action: 'document.add'; name: string; kind?: string; mimeType: string; sha256: string; size: number };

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
  | { action: 'contact.add' | 'contact.update'; contact: Contact }
  | { action: 'document.add'; document: DocumentSummary };

// The person declined, in the dialog or in the Unidy app, or the approval expired.
export class Declined extends Error {}

export interface Core {
  details(): Promise<Details>;
  documents(): Promise<DocumentSummary[]>;
  document(id: string): Promise<DocumentSummary | undefined>;
  documentCopy(id: string): Promise<DocumentCopy>;
  contacts(query: string | undefined): Promise<Contact[]>;
  contact(id: string): Promise<Contact | undefined>;
  cards(): Promise<Card[]>;
  recipient(address: string): Promise<Recipient>;
  prepare(change: Change): Promise<Prepared>;
  // Commits a prepared change; a document's file goes with its commit. Throws Declined.
  commit(prepared: string, approval: Approval, file?: Buffer): Promise<Committed>;
}
