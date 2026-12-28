import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { handleRequest, type Env, type KvLike, type LimiterLike } from './index.ts';
import { LIMITS } from './report.ts';

const ORIGIN = 'https://done.example';
const ID = '3f2b8c1e-9d4a-4e6b-8a7c-1d2e3f4a5b6c';
const TEXT = 'The Add button does nothing';
const GITHUB_TOKEN = 'ghp_secret_token_value';

function body(overrides: Record<string, unknown> = {}) {
  return { v: 1, id: ID, text: TEXT, details: { app: '0.2.8' }, turnstileToken: 'XXXX.DUMMY.TOKEN.XXXX', website: '', ...overrides };
}

function post(payload: unknown, headers: Record<string, string> = {}): Request {
  return new Request('https://worker.example/', {
    method: 'POST',
    headers: { origin: ORIGIN, 'content-type': 'application/json', ...headers },
    body: typeof payload === 'string' ? payload : JSON.stringify(payload),
  });
}

interface Fakes {
  env: Env;
  fetchImpl: typeof fetch;
  kv: KvLike & { store: Map<string, string>; puts: number };
  limiter: LimiterLike & { limit: ReturnType<typeof vi.fn> };
  fetchMock: ReturnType<typeof vi.fn>;
  githubCalls: () => Array<{ url: string; init: RequestInit }>;
  turnstileCalls: () => Array<{ url: string; init: RequestInit }>;
}

type FetchRoute = () => Promise<Response> | Response;

function setup(routes: { turnstile?: FetchRoute; github?: FetchRoute } = {}): Fakes {
  const store = new Map<string, string>();
  const kv = {
    store,
    puts: 0,
    get: vi.fn(async (key: string) => store.get(key) ?? null),
    put: vi.fn(async (key: string, value: string) => { kv.puts += 1; store.set(key, value); }),
  };
  const limiter = { limit: vi.fn(async () => ({ success: true })) };
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes('challenges.cloudflare.com')) return (routes.turnstile ?? (() => Response.json({ success: true })))();
    if (url.includes('api.github.com')) return (routes.github ?? (() => Response.json({ number: 1 }, { status: 201 })))();
    throw new Error(`unexpected request to ${url}`);
  });
  const env: Env = {
    GITHUB_TOKEN,
    TURNSTILE_SECRET: 'turnstile-secret',
    REPO: 'owner/repo',
    ALLOWED_ORIGINS: `${ORIGIN}, https://second.example`,
    SEEN: kv,
    LIMITER: limiter,
  };
  // The mock is called as fetch(url, init); its declared signature only names the first argument
  const callsTo = (part: string) => (fetchMock.mock.calls as unknown as Array<[RequestInfo | URL, RequestInit | undefined]>)
    .filter(([input]) => String(input).includes(part))
    .map(([input, init]) => ({ url: String(input), init: init ?? {} }));
  return {
    env, kv, limiter, fetchMock,
    fetchImpl: fetchMock as unknown as typeof fetch,
    githubCalls: () => callsTo('api.github.com'),
    turnstileCalls: () => callsTo('challenges.cloudflare.com'),
  };
}

async function send(fakes: Fakes, request: Request): Promise<Response> {
  return handleRequest(request, fakes.env, fakes.fetchImpl);
}

function issueSentToGithub(fakes: Fakes): { title: string; body: string; labels: string[] } {
  return JSON.parse(String(fakes.githubCalls()[0].init.body));
}

describe('handleRequest', () => {
  let errors: ReturnType<typeof vi.spyOn>;
  beforeEach(() => { errors = vi.spyOn(console, 'error').mockImplementation(() => {}); });
  afterEach(() => { vi.restoreAllMocks(); });

  describe('who may ask', () => {
    it('answers the preflight of an allowed origin with the CORS headers for that origin only', async () => {
      const fakes = setup();
      const res = await send(fakes, new Request('https://worker.example/', { method: 'OPTIONS', headers: { origin: ORIGIN } }));
      expect(res.status).toBe(204);
      expect(res.headers.get('access-control-allow-origin')).toBe(ORIGIN);
      expect(res.headers.get('access-control-allow-methods')).toContain('POST');
      expect(res.headers.get('access-control-allow-headers')).toContain('Content-Type');
      expect(res.headers.get('vary')).toContain('Origin');
    });

    it('refuses the preflight of another origin, with no CORS headers', async () => {
      const res = await send(setup(), new Request('https://worker.example/', { method: 'OPTIONS', headers: { origin: 'https://evil.example' } }));
      expect(res.status).toBe(403);
      expect(res.headers.get('access-control-allow-origin')).toBeNull();
    });

    it('allows every origin in the list (the list is trimmed)', async () => {
      const fakes = setup();
      const res = await send(fakes, post(body(), { origin: 'https://second.example' }));
      expect(res.status).toBe(200);
      expect(res.headers.get('access-control-allow-origin')).toBe('https://second.example');
    });

    it.each([
      ['another origin', { origin: 'https://evil.example' }],
      ['an origin that only starts like an allowed one', { origin: `${ORIGIN}.evil.example` }],
      ['the same host over http', { origin: 'http://done.example' }],
    ])('refuses %s, and does nothing', async (_name, headers) => {
      const fakes = setup();
      const res = await send(fakes, post(body(), headers));
      expect(res.status).toBe(403);
      expect(res.headers.get('access-control-allow-origin')).toBeNull();
      expect(fakes.fetchMock).not.toHaveBeenCalled();
      expect(fakes.limiter.limit).not.toHaveBeenCalled();
    });

    it('refuses a request with no origin at all', async () => {
      const fakes = setup();
      const request = new Request('https://worker.example/', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body()) });
      expect((await send(fakes, request)).status).toBe(403);
      expect(fakes.fetchMock).not.toHaveBeenCalled();
    });

    it('refuses everything that is not POST or OPTIONS', async () => {
      const res = await send(setup(), new Request('https://worker.example/', { method: 'GET', headers: { origin: ORIGIN } }));
      expect(res.status).toBe(405);
      expect(res.headers.get('allow')).toContain('POST');
    });

    it('refuses a body that does not say it is JSON', async () => {
      const fakes = setup();
      const res = await send(fakes, post(body(), { 'content-type': 'text/plain' }));
      expect(res.status).toBe(415);
      expect(fakes.fetchMock).not.toHaveBeenCalled();
    });
  });

  describe('size', () => {
    it('refuses a body over the limit (413) and never looks at what is in it', async () => {
      const fakes = setup();
      const res = await send(fakes, post('x'.repeat(LIMITS.body + 1)));
      expect(res.status).toBe(413);
      expect(fakes.fetchMock).not.toHaveBeenCalled();
    });

    it('refuses on the announced size when Content-Length says it is too big', async () => {
      const fakes = setup();
      const res = await send(fakes, post(body(), { 'content-length': String(LIMITS.body + 1) }));
      expect(res.status).toBe(413);
      expect(fakes.fetchMock).not.toHaveBeenCalled();
    });

    it('stops reading a body that never ends, after the limit', async () => {
      let pulls = 0;
      const stream = new ReadableStream<Uint8Array>({
        pull(controller) { pulls += 1; controller.enqueue(new Uint8Array(5_000).fill(120)); },
      });
      const request = new Request('https://worker.example/', {
        method: 'POST',
        headers: { origin: ORIGIN, 'content-type': 'application/json' },
        body: stream,
        duplex: 'half',
      } as RequestInit);
      const res = await send(setup(), request);
      expect(res.status).toBe(413);
      // The limit is 24,000 bytes in chunks of 5,000: a handful of reads, not an endless loop
      expect(pulls).toBeLessThan(10);
    });

    it('accepts a body of exactly the limit', async () => {
      const fakes = setup();
      const padding = ' '.repeat(LIMITS.body - JSON.stringify(body()).length);
      const res = await send(fakes, post(JSON.stringify(body()) + padding));
      expect(res.status).toBe(200);
    });
  });

  describe('shape', () => {
    it.each([
      ['not JSON', '{nope'],
      ['no text', body({ text: '' })],
      ['a bad id', body({ id: 'abc' })],
      ['an unknown version', body({ v: 9 })],
    ])('answers 400 to %s, and spends nothing', async (_name, payload) => {
      const fakes = setup();
      const res = await send(fakes, post(payload));
      expect(res.status).toBe(400);
      expect(res.headers.get('access-control-allow-origin')).toBe(ORIGIN);
      expect(fakes.fetchMock).not.toHaveBeenCalled();
      expect(fakes.limiter.limit).not.toHaveBeenCalled();
    });

    it('answers a bot that filled the hidden field with "ok", and does nothing', async () => {
      const fakes = setup();
      const res = await send(fakes, post(body({ website: 'http://spam.example' })));
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ ok: true });
      expect(fakes.fetchMock).not.toHaveBeenCalled();
      expect(fakes.kv.puts).toBe(0);
    });

    it('refuses to work when REPO is not owner/name, so the token can never go to another path', async () => {
      const fakes = setup();
      fakes.env.REPO = 'owner/repo/../../orgs/x';
      const res = await send(fakes, post(body()));
      expect(res.status).toBe(500);
      expect(fakes.githubCalls()).toHaveLength(0);
    });
  });

  describe('a good report', () => {
    it('checks the bot token, opens one issue, remembers the id, and answers ok', async () => {
      const fakes = setup();
      const res = await send(fakes, post(body()));
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ ok: true });
      expect(res.headers.get('access-control-allow-origin')).toBe(ORIGIN);
      expect(fakes.turnstileCalls()).toHaveLength(1);
      expect(fakes.githubCalls()).toHaveLength(1);
      expect(fakes.kv.store.get(ID)).toBe('1');
      expect(fakes.kv.put).toHaveBeenCalledWith(ID, '1', { expirationTtl: 15 * 24 * 60 * 60 });
    });

    it('sends the secret and the token to Turnstile, and never the visitor address', async () => {
      const fakes = setup();
      await send(fakes, post(body(), { 'cf-connecting-ip': '203.0.113.9' }));
      const sent = String(fakes.turnstileCalls()[0].init.body);
      expect(sent).toContain('secret=turnstile-secret');
      expect(sent).toContain('response=XXXX.DUMMY.TOKEN.XXXX');
      expect(sent).not.toMatch(/remoteip|203\.0\.113/);
    });

    it('opens the issue in the configured repository with the token, the title, the label and the report id', async () => {
      const fakes = setup();
      await send(fakes, post(body()));
      const call = fakes.githubCalls()[0];
      expect(call.url).toBe('https://api.github.com/repos/owner/repo/issues');
      expect((call.init.headers as Record<string, string>).Authorization).toBe(`Bearer ${GITHUB_TOKEN}`);
      const issue = issueSentToGithub(fakes);
      expect(issue.title).toBe(`Bug report: \` ${TEXT} \``);
      expect(issue.labels).toEqual(['bug-report']);
      expect(issue.body).toContain(TEXT);
      expect(issue.body).toContain(`Report ID: \`${ID}\``);
      expect(issue.body).toContain('app: 0.2.8');
    });

    it('puts hostile text in a fence, so nobody is pinged and no link is live', async () => {
      const fakes = setup();
      await send(fakes, post(body({ text: '```\n@octocat https://spam.example\n```' })));
      expect(issueSentToGithub(fakes).body).toContain('````text\n```\n@octocat https://spam.example\n```\n````');
    });

    it('never puts the visitor address, the token or the Turnstile secret in the issue', async () => {
      const fakes = setup();
      await send(fakes, post(body(), { 'cf-connecting-ip': '203.0.113.9' }));
      const issue = JSON.stringify(issueSentToGithub(fakes));
      expect(issue).not.toMatch(/203\.0\.113|ghp_secret|turnstile-secret/);
    });
  });

  describe('a report that was sent before', () => {
    it('answers ok without a second issue, and spends no rate limit slot and no bot check', async () => {
      const fakes = setup();
      expect((await send(fakes, post(body()))).status).toBe(200);
      const again = await send(fakes, post(body({ turnstileToken: 'another-token' })));
      expect(again.status).toBe(200);
      expect(await again.json()).toEqual({ ok: true, duplicate: true });
      expect(fakes.githubCalls()).toHaveLength(1);
      expect(fakes.turnstileCalls()).toHaveLength(1);
      expect(fakes.limiter.limit).toHaveBeenCalledTimes(1);
    });

    it('treats a different id as a different report', async () => {
      const fakes = setup();
      await send(fakes, post(body()));
      await send(fakes, post(body({ id: '9a8b7c6d-5e4f-4a3b-9c2d-1e0f9a8b7c6d' })));
      expect(fakes.githubCalls()).toHaveLength(2);
    });

    it('known limitation: two requests with the same id at the same moment can both open an issue', async () => {
      // KV is eventually consistent and GitHub has no idempotency key, so this race can't be closed here. Both issues carry
      // the report id, which makes the duplicate easy to find. A lost report is worse than a duplicate, see handleRequest.
      const fakes = setup();
      const [a, b] = await Promise.all([send(fakes, post(body())), send(fakes, post(body()))]);
      expect([a.status, b.status]).toEqual([200, 200]);
      const created = fakes.githubCalls();
      expect(created.length).toBeGreaterThanOrEqual(1);
      expect(created.length).toBeLessThanOrEqual(2);
      for (const call of created) expect(String(call.init.body)).toContain(ID);
    });
  });

  describe('when GitHub does not create the issue', () => {
    it.each([
      ['says the token is wrong (401)', () => new Response('bad credentials', { status: 401 })],
      ['says the repository is not found (404)', () => new Response('nope', { status: 404 })],
      ['is rate limiting (403)', () => new Response('slow down', { status: 403 })],
      ['answers 200 and not 201', () => new Response('{}', { status: 200 })],
    ])('%s: answers 502 (clearly no issue) and does NOT remember the id, so a retry can still create it', async (_name, github) => {
      const fakes = setup({ github });
      const res = await send(fakes, post(body()));
      expect(res.status).toBe(502);
      expect(fakes.kv.store.has(ID)).toBe(false);
      // The same report, sent again once GitHub is back, becomes an issue
      const retry = setup();
      retry.kv.store.clear();
      expect((await send(retry, post(body()))).status).toBe(200);
      expect(retry.githubCalls()).toHaveLength(1);
    });

    it('answers 504 "upstream-unknown" when the GitHub call throws or times out, because the issue may exist; the id is not remembered', async () => {
      const fakes = setup({ github: () => { throw new DOMException('timed out', 'TimeoutError'); } });
      const res = await send(fakes, post(body()));
      expect(res.status).toBe(504);
      expect(await res.json()).toEqual({ error: 'upstream-unknown' });
      expect(fakes.kv.store.has(ID)).toBe(false);
    });

    it.each([500, 502, 503])('answers 504 "upstream-unknown" when GitHub answers %i, because the issue may exist', async (status) => {
      const fakes = setup({ github: () => new Response('boom', { status }) });
      const res = await send(fakes, post(body()));
      expect(res.status).toBe(504);
      expect(await res.json()).toEqual({ error: 'upstream-unknown' });
      expect(fakes.kv.store.has(ID)).toBe(false);
    });

    it('can recover: a failed attempt followed by a good one makes exactly one issue on the same store', async () => {
      let attempt = 0;
      const fakes = setup({ github: () => (++attempt === 1 ? new Response('boom', { status: 500 }) : Response.json({}, { status: 201 })) });
      expect((await send(fakes, post(body()))).status).toBe(504);
      expect((await send(fakes, post(body({ turnstileToken: 'fresh-token' })))).status).toBe(200);
      expect((await send(fakes, post(body({ turnstileToken: 'fresh-token-2' })))).status).toBe(200);
      expect(fakes.githubCalls()).toHaveLength(2); // the failed try and the good one; the third request was a known report
      expect(fakes.kv.store.get(ID)).toBe('1');
    });

    it('does not put the token or the report text in the log', async () => {
      const fakes = setup({ github: () => new Response('bad credentials', { status: 401 }) });
      await send(fakes, post(body()));
      expect(errors).toHaveBeenCalled();
      expect(JSON.stringify(errors.mock.calls)).not.toMatch(new RegExp(`${GITHUB_TOKEN}|${TEXT}|${ID}`));
    });
  });

  describe('the bot check', () => {
    it('answers 403 and opens no issue when Turnstile says the token is not valid', async () => {
      const fakes = setup({ turnstile: () => Response.json({ success: false, 'error-codes': ['invalid-input-response'] }) });
      const res = await send(fakes, post(body()));
      expect(res.status).toBe(403);
      expect(await res.json()).toEqual({ error: 'bot-check' });
      expect(fakes.githubCalls()).toHaveLength(0);
      expect(fakes.kv.store.has(ID)).toBe(false);
    });

    it('answers 403 for a token that was already used', async () => {
      const fakes = setup({ turnstile: () => Response.json({ success: false, 'error-codes': ['timeout-or-duplicate'] }) });
      expect((await send(fakes, post(body()))).status).toBe(403);
    });

    it.each([
      ['an internal error', () => Response.json({ success: false, 'error-codes': ['internal-error'] })],
      ['a server error', () => new Response('down', { status: 503 })],
      ['a network failure', () => { throw new TypeError('network'); }],
      ['a timeout', () => { throw new DOMException('timed out', 'TimeoutError'); }],
    ])('answers 502 (try again later, not "refused") on %s, and opens no issue', async (_name, turnstile) => {
      const fakes = setup({ turnstile });
      const res = await send(fakes, post(body()));
      expect(res.status).toBe(502);
      expect(fakes.githubCalls()).toHaveLength(0);
    });

    describe('what is logged, so a wrong setting can be found with `wrangler tail`', () => {
      const logged = () => errors.mock.calls.map((call: unknown[]) => call.join(' ')).join('\n');

      it('names a wrong or missing TURNSTILE_SECRET, which Cloudflare answers with HTTP 400, and still tells the app to try later', async () => {
        const fakes = setup({ turnstile: () => Response.json({ success: false, 'error-codes': ['invalid-input-secret'] }, { status: 400 }) });
        const res = await send(fakes, post(body()));
        expect(res.status).toBe(502);
        expect(await res.json()).toEqual({ error: 'bot-check-unavailable' });
        expect(logged()).toMatch(/TURNSTILE_SECRET/);
        expect(logged()).toMatch(/HTTP 400: invalid-input-secret/);
        expect(fakes.githubCalls()).toHaveLength(0);
      });

      it('names a missing secret in the same way, also when the answer is HTTP 200', async () => {
        const fakes = setup({ turnstile: () => Response.json({ success: false, 'error-codes': ['missing-input-secret'] }) });
        expect((await send(fakes, post(body()))).status).toBe(502);
        expect(logged()).toMatch(/TURNSTILE_SECRET.*missing-input-secret/);
      });

      it('logs the status of a Turnstile server error, and its error code', async () => {
        const fakes = setup({ turnstile: () => Response.json({ success: false, 'error-codes': ['internal-error'] }, { status: 500 }) });
        await send(fakes, post(body()));
        expect(logged()).toMatch(/Turnstile answered HTTP 500: internal-error/);
      });

      it.each([
        ['a server that is down', () => new Response('down', { status: 503 }), /Turnstile answered HTTP 503/],
        ['a network failure', () => { throw new TypeError('network'); }, /Turnstile request failed or timed out/],
        ['an answer that is not JSON', () => new Response('<html>oops</html>', { status: 200 }), /HTTP 200 with something that is not JSON/],
        ['an internal error in a normal answer, with its status and code', () => Response.json({ success: false, 'error-codes': ['internal-error'] }), /internal error \(HTTP 200: internal-error\)/],
        ['an answer whose body can not be read as a failed request, not as bad JSON', () => ({ ok: true, status: 200, text: () => Promise.reject(new TypeError('stream broke')) }) as unknown as Response, /request failed or timed out/],
      ])('logs %s', async (_name, turnstile, expected) => {
        const fakes = setup({ turnstile });
        expect((await send(fakes, post(body()))).status).toBe(502);
        expect(logged()).toMatch(expected);
      });

      it('does not call an unreadable body "not JSON"', async () => {
        const fakes = setup({ turnstile: () => ({ ok: true, status: 200, text: () => Promise.reject(new TypeError('stream broke')) }) as unknown as Response });
        await send(fakes, post(body()));
        expect(logged()).not.toMatch(/not JSON/);
      });

      it('says so when a 200 answer is neither a yes nor a refusal with a reason, and still refuses (403)', async () => {
        const fakes = setup({ turnstile: () => Response.json({}) });
        expect((await send(fakes, post(body()))).status).toBe(403);
        expect(logged()).toMatch(/Turnstile gave no clear answer \(HTTP 200, no error code\)/);
        expect(fakes.githubCalls()).toHaveLength(0);
      });

      it('finds a secret error even after more codes than are logged', async () => {
        const codes = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'invalid-input-secret'];
        const fakes = setup({ turnstile: () => Response.json({ success: false, 'error-codes': codes }, { status: 400 }) });
        expect((await send(fakes, post(body()))).status).toBe(502);
        expect(logged()).toMatch(/Turnstile refused the TURNSTILE_SECRET \(HTTP 400: a, b, c, d, e\)/);
      });

      it('logs only short lowercase error codes, so an odd answer can not put anything else in the log', async () => {
        const odd = ['Has Spaces And CAPS', 'x'.repeat(100), 42, { a: 1 }, 'ok-code'];
        const fakes = setup({ turnstile: () => Response.json({ success: false, 'error-codes': odd }, { status: 500 }) });
        await send(fakes, post(body()));
        expect(logged()).toMatch(/HTTP 500: ok-code$/m);
        expect(logged()).not.toMatch(/Has Spaces|xxxx|42/);
      });

      it('keeps at most five error codes', async () => {
        const codes = ['a', 'b', 'c', 'd', 'e', 'f', 'g'];
        const fakes = setup({ turnstile: () => Response.json({ success: false, 'error-codes': codes }, { status: 500 }) });
        await send(fakes, post(body()));
        expect(logged()).toMatch(/HTTP 500: a, b, c, d, e$/m);
      });

      it('never logs the secret, the token or the report text', async () => {
        const fakes = setup({ turnstile: () => Response.json({ success: false, 'error-codes': ['invalid-input-secret'] }, { status: 400 }) });
        await send(fakes, post(body()));
        expect(logged()).not.toMatch(new RegExp(`turnstile-secret|XXXX.DUMMY.TOKEN.XXXX|${TEXT}|${ID}`));
      });

      it('does not log a refused or used-up token, which is routine', async () => {
        const fakes = setup({ turnstile: () => Response.json({ success: false, 'error-codes': ['invalid-input-response'] }) });
        expect((await send(fakes, post(body()))).status).toBe(403);
        expect(errors).not.toHaveBeenCalled();
      });
    });

    it('never opens an issue when Turnstile gives no clear yes', async () => {
      const fakes = setup({ turnstile: () => Response.json({}) });
      expect((await send(fakes, post(body()))).status).toBe(403);
      expect(fakes.githubCalls()).toHaveLength(0);
    });
  });

  describe('the rate limit', () => {
    it('answers 429 with Retry-After, and spends no bot check and no GitHub call', async () => {
      const fakes = setup();
      fakes.limiter.limit.mockResolvedValue({ success: false });
      const res = await send(fakes, post(body()));
      expect(res.status).toBe(429);
      expect(res.headers.get('retry-after')).toBe('60');
      expect(fakes.fetchMock).not.toHaveBeenCalled();
    });

    it('uses a fingerprint of the address as the key, not the address', async () => {
      const fakes = setup();
      await send(fakes, post(body(), { 'cf-connecting-ip': '203.0.113.9' }));
      const [{ key }] = fakes.limiter.limit.mock.calls[0] as [{ key: string }];
      expect(key).toMatch(/^[0-9a-f]{16}$/);
      expect(key).not.toContain('203');
    });

    it('gives one visitor one key, and another visitor another', async () => {
      const fakes = setup();
      await send(fakes, post(body({ id: '11111111-1111-4111-8111-111111111111' }), { 'cf-connecting-ip': '203.0.113.9' }));
      await send(fakes, post(body({ id: '22222222-2222-4222-8222-222222222222' }), { 'cf-connecting-ip': '203.0.113.9' }));
      await send(fakes, post(body({ id: '33333333-3333-4333-8333-333333333333' }), { 'cf-connecting-ip': '198.51.100.4' }));
      const keys = fakes.limiter.limit.mock.calls.map(([arg]) => (arg as { key: string }).key);
      expect(keys[0]).toBe(keys[1]);
      expect(keys[2]).not.toBe(keys[0]);
    });

    it('carries on when the limiter itself fails (the bot check still has to pass)', async () => {
      const fakes = setup();
      fakes.limiter.limit.mockRejectedValue(new Error('limiter down'));
      expect((await send(fakes, post(body()))).status).toBe(200);
      const blocked = setup({ turnstile: () => Response.json({ success: false }) });
      blocked.limiter.limit.mockRejectedValue(new Error('limiter down'));
      expect((await send(blocked, post(body()))).status).toBe(403);
    });
  });

  describe('the store of known ids', () => {
    it('carries on when reading it fails', async () => {
      const fakes = setup();
      fakes.kv.get = vi.fn(async () => { throw new Error('kv down'); });
      expect((await send(fakes, post(body()))).status).toBe(200);
      expect(fakes.githubCalls()).toHaveLength(1);
    });

    it('still answers ok when writing it fails after the issue exists', async () => {
      const fakes = setup();
      fakes.kv.put = vi.fn(async () => { throw new Error('kv down'); });
      const res = await send(fakes, post(body()));
      expect(res.status).toBe(200);
      expect(fakes.githubCalls()).toHaveLength(1);
    });
  });
});
