import { HelperError, type Channel } from '../helper/client.ts';
import type { Approval, Prepared } from './core.ts';

// How the person approves a change, where neither a script nor an agent can answer for them
// (A3, A3a, A3b): never the terminal's own question, an agent's stdin or the MCP client.
export interface Approver {
  // The approval of core's prepared change, or undefined when the person declined on this computer.
  approve(prepared: Prepared): Promise<Approval | undefined>;
}

// The helper checks core's signature over the statement against core's pinned key, shows the
// statement word for word in the computer's own dialog, and signs it with the approval key (a
// Secure Enclave key, usable only through this op) after the person's check.
export function keyApprover(channel: Channel, keyName: string): Approver {
  return {
    async approve(prepared) {
      try {
        const params = {
          name: keyName,
          statement: prepared.statement,
          nonce: prepared.nonce.toString('base64'),
          signature: prepared.signature.toString('base64url'),
        };
        const a = await channel.call('approve', params, undefined);
        return { signature: Buffer.from(String(a.signature), 'base64url') };
      } catch (error) {
        if (error instanceof HelperError && error.code === 'denied') return undefined;
        throw error;
      }
    },
  };
}

// On a computer that cannot show core's words itself: core asks the person in the Unidy app.
export const inUnidyApprover: Approver = {
  approve: async () => ({ inUnidy: true }),
};
