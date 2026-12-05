import { describe, expect, it, vi } from 'vitest';
import { buildReport } from './bugReport.ts';
import { SEND_TIMEOUT_MS, outcomeMessage, sendReport, sendReportOnce, type SendOutcome } from './bugReportSend.ts';

const ID = '3f2b8c1e-9d4a-4e6b-8a7c-1d2e3f4a5b6c';
const URL = 'https://reports.example/';
const report = buildReport(
  {
    id: ID,
    text: 'The Add button does nothing',
    includeDetails: false,
    environment: { appVersion: '0.2.8', view: 'list', userAgent: '', viewportWidth: 1, viewportHeight: 1, darkMode: false, density: 'compact', installed: false, online: true },
  },
  'token',
);

function sendWith(response: () => Response | Promise<Response>, extra: { isOnline?: () => boolean; timeoutMs?: number } = {}) {
  const fetchImpl = vi.fn(async () => response()) as unknown as typeof fetch;
  return { fetchImpl, result: sendReport(report, { url: URL, fetchImpl, ...extra }) };
}

describe('sendReport', () => {
  it('says "sent" when the Worker answers ok', async () => {
    expect(await sendWith(() => Response.json({ ok: true })).result).toBe('sent');
  });

  it('says "sent" for a report the Worker already had', async () => {
    expect(await sendWith(() => Response.json({ ok: true, duplicate: true })).result).toBe('sent');
  });

  it('posts the report as JSON with no cookies, no referrer and no cache', async () => {
    const { fetchImpl, result } = sendWith(() => Response.json({ ok: true }));
    await result;
    const [url, init] = (fetchImpl as unknown as ReturnType<typeof vi.fn>).mock.calls[0] as [string, RequestInit];
    expect(url).toBe(URL);
    expect(init.method).toBe('POST');
    expect(init.credentials).toBe('omit');
    expect(init.referrerPolicy).toBe('no-referrer');
    expect(init.cache).toBe('no-store');
    expect((init.headers as Record<string, string>)['Content-Type']).toBe('application/json');
    expect(JSON.parse(String(init.body))).toEqual(report);
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it('sends only the report: no extra header that could carry an identity', async () => {
    const { fetchImpl, result } = sendWith(() => Response.json({ ok: true }));
    await result;
    const [, init] = (fetchImpl as unknown as ReturnType<typeof vi.fn>).mock.calls[0] as [string, RequestInit];
    expect(Object.keys(init.headers as Record<string, string>)).toEqual(['Content-Type']);
  });

  it.each<[string, () => Response, SendOutcome]>([
    ['a report that is too big (413)', () => new Response('{}', { status: 413 }), 'rejected'],
    ['a report in the wrong shape (400)', () => new Response('{}', { status: 400 }), 'rejected'],
    ['a wrong content type (415)', () => new Response('{}', { status: 415 }), 'rejected'],
    ['a refused bot check (403)', () => new Response('{}', { status: 403 }), 'bot-check'],
    ['too many reports (429)', () => new Response('{}', { status: 429 }), 'busy'],
    ['a Worker problem (500)', () => new Response('{}', { status: 500 }), 'unavailable'],
    ['GitHub trouble behind it (502)', () => new Response('{}', { status: 502 }), 'unavailable'],
    ['a GitHub call that may have made the issue (504)', () => new Response('{}', { status: 504 }), 'unknown'],
    ['a server that is down (503)', () => new Response('{}', { status: 503 }), 'unavailable'],
    ['an address that is gone (404)', () => new Response('{}', { status: 404 }), 'unavailable'],
  ])('maps %s to "%s"', async (_name, response, expected) => {
    expect(await sendWith(response).result).toBe(expected);
  });

  it('does not call it sent when a 200 answer is not the Worker\'s (a sign-in page, a proxy)', async () => {
    expect(await sendWith(() => new Response('<html>Please sign in</html>', { status: 200 })).result).toBe('unknown');
    expect(await sendWith(() => Response.json({ ok: false })).result).toBe('unknown');
    expect(await sendWith(() => Response.json({})).result).toBe('unknown');
    expect(await sendWith(() => Response.json(null)).result).toBe('unknown');
  });

  it('says "unknown" when the request times out, because the report may have arrived', async () => {
    expect(await sendWith(() => { throw new DOMException('timed out', 'TimeoutError'); }).result).toBe('unknown');
    expect(await sendWith(() => { throw new DOMException('aborted', 'AbortError'); }).result).toBe('unknown');
  });

  it('really gives up on a request that never answers', async () => {
    const fetchImpl = vi.fn((_url: string, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(init.signal?.reason));
    })) as unknown as typeof fetch;
    expect(await sendReport(report, { url: URL, fetchImpl, timeoutMs: 20 })).toBe('unknown');
  });

  it('says "offline" for a network error with no connection, "unknown" with one', async () => {
    const fail = () => { throw new TypeError('Failed to fetch'); };
    expect(await sendWith(fail, { isOnline: () => false }).result).toBe('offline');
    expect(await sendWith(fail, { isOnline: () => true }).result).toBe('unknown');
  });

  it('never throws, whatever goes wrong', async () => {
    expect(await sendWith(() => { throw new Error('anything'); }, { isOnline: () => true }).result).toBe('unknown');
  });

  it('allows twenty seconds', () => {
    expect(SEND_TIMEOUT_MS).toBe(20_000);
  });
});

describe('sendReportOnce', () => {
  /** A fetch that answers only when `release` is called, and counts how often it was called */
  function slowFetch() {
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const fetchImpl = vi.fn(async () => { await gate; return Response.json({ ok: true }); }) as unknown as typeof fetch;
    return { fetchImpl, release };
  }

  it('joins a send that is already under way for the same report id, instead of sending again', async () => {
    const { fetchImpl, release } = slowFetch();
    const first = sendReportOnce(report, { url: URL, fetchImpl });
    const second = sendReportOnce(report, { url: URL, fetchImpl }); // the sheet was closed and opened again
    release();
    expect(await Promise.all([first, second])).toEqual(['sent', 'sent']);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('sends again once the first send is over, so pressing Send after a failed try works', async () => {
    const answers = [new Response('{}', { status: 502 }), Response.json({ ok: true })];
    const fetchImpl = vi.fn(async () => answers.shift() as Response) as unknown as typeof fetch;
    expect(await sendReportOnce(report, { url: URL, fetchImpl })).toBe('unavailable');
    expect(await sendReportOnce(report, { url: URL, fetchImpl })).toBe('sent');
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('does not join sends of different reports', async () => {
    const { fetchImpl, release } = slowFetch();
    const other = { ...report, id: '9a8b7c6d-5e4f-4a3b-9c2d-1e0f9a8b7c6d' };
    const first = sendReportOnce(report, { url: URL, fetchImpl });
    const second = sendReportOnce(other, { url: URL, fetchImpl });
    release();
    await Promise.all([first, second]);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('forgets a send that ended in a time-out, so the next try is not stuck behind it', async () => {
    const fail = vi.fn(async () => { throw new DOMException('timed out', 'TimeoutError'); }) as unknown as typeof fetch;
    expect(await sendReportOnce(report, { url: URL, fetchImpl: fail })).toBe('unknown');
    const ok = vi.fn(async () => Response.json({ ok: true })) as unknown as typeof fetch;
    expect(await sendReportOnce(report, { url: URL, fetchImpl: ok })).toBe('sent');
  });
});

describe('outcomeMessage', () => {
  const outcomes: Array<Exclude<SendOutcome, 'sent'>> = ['rejected', 'bot-check', 'busy', 'offline', 'unavailable', 'unknown'];

  it('has a different message for each outcome that is not "sent"', () => {
    const messages = outcomes.map(outcomeMessage);
    expect(new Set(messages).size).toBe(outcomes.length);
    for (const message of messages) expect(message.length).toBeGreaterThan(20);
  });

  it('tells the person their report is still there, except when trying again can not help', () => {
    for (const outcome of ['offline', 'unavailable', 'unknown'] as const) expect(outcomeMessage(outcome)).toMatch(/still here/);
  });

  it('says a report that may have arrived should not be counted twice, and does not promise more', () => {
    expect(outcomeMessage('unknown')).toMatch(/not be counted twice/);
  });
});
