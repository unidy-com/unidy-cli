import { HelperError, type Channel } from '../helper/client.ts';
import type { Approval, Prepared } from './core.ts';

// How the person approves a change an agent asks for, where the agent cannot answer for them
// (A3, A3a, A3b). Never the agent's stdin or the MCP client: the model could answer those.
export interface Approver {
  // The approval of core's prepared change, or undefined when the person declined on this computer.
  approve(prepared: Prepared): Promise<Approval | undefined>;
}

// The approval key: a Secure Enclave or TPM key, made by the helper's approval.create and usable
// only through its approve op, registered with core at `unidy mcp login`.
export const APPROVAL_KEY = 'mcp.approval';

// The helper as unidy mcp may use it. Its first request restricts the helper, for as long as it
// runs, to items and keys named mcp.*, and no clipboard: whatever an agent asks, this process can
// reach no vault, code or password, nor unidy's own session (A1).
export const AGENT_PREFIX = 'mcp.';

export async function restrictedHelper(channel: Channel): Promise<Channel> {
  await channel.call('restrict', { prefix: AGENT_PREFIX }, 15_000);
  return channel;
}

// The helper checks core's signature over the statement against core's pinned key, shows the
// statement word for word, and signs it with the approval key after the person's check.
export function keyApprover(channel: Channel): Approver {
  return {
    async approve(prepared) {
      try {
        const params = {
          name: APPROVAL_KEY,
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

// On a computer without Touch ID or Windows Hello: core asks the person in the Unidy app.
export const inUnidyApprover: Approver = {
  approve: async () => ({ inUnidy: true }),
};
