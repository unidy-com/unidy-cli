import { describe, expect, it } from 'vitest';
import { createHttp } from '../src/http.ts';
import { capture } from './deps.ts';

describe('debug output', () => {
  it('prints the method, the address without its query, and the status, and nothing of the content', async () => {
    const seen: RequestInit[] = [];
    const c = capture({
      fetch: async (_url, init) => {
        seen.push(init ?? {});
        return new Response('{"access_token":"at-1"}', { status: 201 });
      },
    });
    const http = createHttp(c.deps.fetch, c.deps.io, true);
    await http.request('POST', 'https://id.unidy.com/cli/token?code=abc#frag', {
      headers: { authorization: 'DPoP at-0', dpop: 'proof-0' },
      body: 'refresh_token=rt-0',
    });
    expect(c.err).toEqual(['debug POST https://id.unidy.com/cli/token 201']);
    expect(seen[0]?.redirect).toBe('error');
  });

  it('prints a request that failed without its reason', async () => {
    const c = capture({ fetch: () => Promise.reject(new Error('connect ECONNREFUSED token=at-1')) });
    const http = createHttp(c.deps.fetch, c.deps.io, true);
    await expect(http.request('GET', 'https://id.unidy.com/me')).rejects.toThrow();
    expect(c.err).toEqual(['debug GET https://id.unidy.com/me failed']);
  });

  it('prints nothing without --debug', async () => {
    const c = capture({ fetch: async () => new Response('', { status: 200 }) });
    await createHttp(c.deps.fetch, c.deps.io, false).request('GET', 'https://id.unidy.com/me');
    expect(c.err).toEqual([]);
  });

  it('is turned on by --debug', async () => {
    const { run } = await import('../src/main.ts');
    const c = capture({ fetch: async () => new Response('{"version":"0.1.0"}', { status: 200 }) });
    await run(['version', '--check', '--debug'], c.deps);
    expect(c.err).toEqual(['debug GET https://registry.npmjs.org/@unidy%2fcli/latest 200']);
  });
});
