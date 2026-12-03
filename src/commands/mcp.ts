import { runAgents } from '../mcp/run.ts';
import type { Context, Result } from '../types.ts';

// `unidy mcp`: serves the agent that started it, on its input and output, until it closes them.
export async function mcp(ctx: Context): Promise<Result> {
  const { channel, hello } = await ctx.helper();
  await runAgents({ channel, approvals: hello.approvals, http: ctx.http, clock: ctx.clock, stateDir: ctx.stateDir, input: ctx.stdin, write: ctx.write });
  return { lines: [], data: undefined };
}
