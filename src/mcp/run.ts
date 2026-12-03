import type { Readable } from 'node:stream';
import { inUnidyApprover, keyApprover } from '../core/approve.ts';
import { HttpCore } from '../core/http.ts';
import type { Channel } from '../helper/client.ts';
import type { Http } from '../http.ts';
import type { Clock } from '../session/oauth.ts';
import { AGENT } from '../session/profile.ts';
import { Session } from '../session/session.ts';
import { approvalName } from '../session/store.ts';
import { restrictedHelper } from './approve.ts';
import { localFiles } from './files.ts';
import { agentKeychain } from './keychain.ts';
import { serve } from './server.ts';

export interface AgentRun {
  // The computer's helper, freshly started: restricted here before anything else is asked of it.
  channel: Channel;
  // Whether this computer shows Unidy's words itself and signs the approval.
  approvals: boolean;
  http: Http;
  clock: Clock;
  stateDir: string;
  input: Readable;
  write: (line: string) => void;
}

// unidy mcp, whole: the helper restricted to the agents' own names, their narrower sign-in, core
// through it, and the tools served until the agent closes the input.
export async function runAgents(run: AgentRun): Promise<void> {
  const restricted = await restrictedHelper(run.channel);
  const core = new HttpCore(new Session(agentKeychain(restricted), run.http, run.clock, AGENT, run.stateDir), run.clock);
  let limit: Promise<number> | undefined;
  const maxBytes = (): Promise<number> =>
    (limit ??= core.limits().then(
      (l) => l.documentBytes,
      (error: unknown) => {
        limit = undefined;
        throw error;
      },
    ));
  await serve(run.input, run.write, {
    core,
    approver: run.approvals ? keyApprover(restricted, approvalName(AGENT)) : inUnidyApprover,
    files: localFiles(maxBytes),
  });
}
