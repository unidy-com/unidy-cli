// What a sign-in asks of the computer: its one keychain item, and signatures by its key. unidy's
// own helper gives it whole; unidy mcp's gives only names under `mcp.` (src/mcp/keychain.ts).
export interface Keychain {
  getItem(name: string): Promise<Buffer | undefined>;
  setItem(name: string, value: Buffer, options: { presence: boolean }): Promise<void>;
  deleteItem(name: string): Promise<void>;
  // An ES256 signature (raw r||s) by a key that never leaves the computer.
  sign(name: string, message: Buffer): Promise<Buffer>;
  deleteKey(name: string): Promise<void>;
  // Removes the key that approves changes for this sign-in, where the computer has one.
  deleteApprovalKey(name: string): Promise<void>;
}

// A P-256 public key (RFC 7517).
export interface Jwk {
  kty: 'EC';
  crv: 'P-256';
  x: string;
  y: string;
}
