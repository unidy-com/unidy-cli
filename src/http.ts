import type { Io } from './types.ts';

export interface Http {
  request(method: string, url: string, init?: { headers?: Record<string, string>; body?: string | Uint8Array; timeoutMs?: number }): Promise<Response>;
}

// With debug on, each request prints its method, the address without its query, and the status:
// never a header, a body, a token or a proof.
export function createHttp(fetchFn: typeof fetch, io: Io, debug: boolean): Http {
  return {
    async request(method, url, init = {}) {
      const where = describe(url);
      try {
        const response = await fetchFn(url, {
          method,
          ...(init.headers === undefined ? {} : { headers: init.headers }),
          ...(init.body === undefined ? {} : { body: init.body }),
          ...(init.timeoutMs === undefined ? {} : { signal: AbortSignal.timeout(init.timeoutMs) }),
          redirect: 'error',
        });
        if (debug) io.err(`debug ${method} ${where} ${response.status}`);
        return response;
      } catch (error) {
        if (debug) io.err(`debug ${method} ${where} failed`);
        throw error;
      }
    },
  };
}

function describe(url: string): string {
  const parsed = new URL(url);
  return `${parsed.origin}${parsed.pathname}`;
}
