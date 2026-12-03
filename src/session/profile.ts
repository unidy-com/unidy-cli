// Unidy's sign-in service, and the two sign-ins this computer can hold: unidy's own, and the AI
// agents', which is apart and narrower (README, "AI agents on your computer").
export const ISSUER = 'https://id.unidy.com';

// Every address unidy asks there for its sign-in, each in one place. Hydra serves the device flow;
// core renews, since it is core that checks the proof by the computer's key.
export const ADDRESS = {
  deviceAuthorization: '/oauth2/device/auth',
  deviceToken: '/oauth2/token',
  renewal: '/cli/token',
  revocation: '/oauth2/revoke',
  session: '/cli/session',
} as const;

export interface Profile {
  // The OAuth client: public, with the device code and refresh token grants only.
  clientId: string;
  // What this sign-in may do; the sign-in page names each in plain words.
  scopes: readonly string[];
  // Every keychain name of this sign-in starts with it. unidy mcp's helper is restricted to its own.
  prefix: '' | 'mcp.';
}

// No scope grants a secret, a sign-in method, Protect mode, a kit, the document PIN or a payment:
// those stay in the apps.
export const CLI: Profile = {
  clientId: 'unidy-cli',
  scopes: [
    'offline_access',
    'details.read',
    'details.write',
    'documents.list',
    'documents.read',
    'documents.share',
    'documents.add',
    'contacts.read',
    'contacts.write',
    'cards.read',
    'shares.read',
    'shares.end',
  ],
  prefix: '',
};

// Exactly what unidy mcp's eight tools need.
export const AGENT: Profile = {
  clientId: 'unidy-cli-agent',
  scopes: ['offline_access', 'details.read', 'documents.list', 'documents.read', 'documents.share', 'documents.add', 'contacts.read', 'contacts.write', 'cards.read'],
  prefix: 'mcp.',
};
