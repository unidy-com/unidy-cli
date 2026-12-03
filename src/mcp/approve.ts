import type { Channel } from '../helper/client.ts';

// The helper as unidy mcp may use it. Its first request restricts the helper, for as long as it
// runs, to items and keys named mcp.*, and no clipboard: whatever an agent asks, this process can
// reach no vault, code or password, nor unidy's own session (A1).
export const AGENT_PREFIX = 'mcp.';

export async function restrictedHelper(channel: Channel): Promise<Channel> {
  await channel.call('restrict', { prefix: AGENT_PREFIX }, 15_000);
  return channel;
}
