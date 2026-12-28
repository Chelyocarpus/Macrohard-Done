import { describe, expect, it, vi } from 'vitest';
import { MAX_CHANGELOG_CHARS, fetchServerChangelog, loadBundledChangelog } from './changelogSource.ts';
import { parseChangelog } from './changelog.ts';

const answer = (body: string, ok = true) => vi.fn(async () => ({ ok, text: async () => body }) as Response);

describe('fetchServerChangelog', () => {
  it('returns the text and skips the browser cache', async () => {
    const fetcher = answer('## [1.0.0] - 2026-01-01\n- a');
    expect(await fetchServerChangelog('/changelog.md', fetcher as never)).toBe('## [1.0.0] - 2026-01-01\n- a');
    expect(fetcher).toHaveBeenCalledWith('/changelog.md', expect.objectContaining({ cache: 'no-store' }));
  });

  it('gives null (unknown) for a server error or being offline', async () => {
    expect(await fetchServerChangelog('/changelog.md', answer('nope', false) as never)).toBeNull();
    expect(await fetchServerChangelog('/changelog.md', vi.fn(async () => { throw new TypeError('offline'); }) as never)).toBeNull();
  });

  it('refuses a reply that is too big', async () => {
    expect(await fetchServerChangelog('/changelog.md', answer('x'.repeat(MAX_CHANGELOG_CHARS + 1)) as never)).toBeNull();
    expect(await fetchServerChangelog('/changelog.md', answer('x'.repeat(MAX_CHANGELOG_CHARS)) as never)).not.toBeNull();
  });

  it('gives up when there is no answer in time, and also when the body never finishes', async () => {
    const hanging = vi.fn((_url: string, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
    }));
    expect(await fetchServerChangelog('/changelog.md', hanging as never, 20)).toBeNull();

    const slowBody = vi.fn((_url: string, init?: RequestInit) => Promise.resolve({
      ok: true,
      text: () => new Promise<string>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
      }),
    } as Response));
    expect(await fetchServerChangelog('/changelog.md', slowBody as never, 20)).toBeNull();
  });
});

describe('fetchServerChangelog: the size limit holds before the whole reply is in memory', () => {
  const encoder = new TextEncoder();

  /** A real Response over a stream, so the body can be read in pieces. `state` tells how much was pulled and whether it was cancelled. */
  function streamedResponse(chunks: Uint8Array[], headers: Record<string, string> = {}) {
    const state = { pulled: 0, cancelled: false };
    let index = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        state.pulled++;
        if (index < chunks.length) controller.enqueue(chunks[index++]);
        else controller.close();
      },
      cancel() { state.cancelled = true; },
    });
    return { response: new Response(stream, { headers }), state };
  }

  it('refuses a reply that says it is too big, without reading it', async () => {
    const { response, state } = streamedResponse([encoder.encode('x')], { 'content-length': String(MAX_CHANGELOG_CHARS + 1) });
    const text = vi.spyOn(response, 'text');
    expect(await fetchServerChangelog('/changelog.md', vi.fn(async () => response) as never)).toBeNull();
    expect(text).not.toHaveBeenCalled();
    expect(state.cancelled).toBe(true);
  });

  it('stops reading a reply that has no length once it is past the limit, and drops the connection', async () => {
    const piece = encoder.encode('x'.repeat(100_000));
    const { response, state } = streamedResponse(Array.from({ length: 100 }, () => piece)); // 10 MB in total, no content-length
    expect(await fetchServerChangelog('/changelog.md', vi.fn(async () => response) as never)).toBeNull();
    expect(state.cancelled).toBe(true);
    expect(state.pulled).toBeLessThan(20); // about 5 chunks reach the 500 000 limit; reading it all would pull all 100
  });

  it('reads a streamed reply that is exactly at the limit', async () => {
    const piece = encoder.encode('x'.repeat(50_000));
    const { response } = streamedResponse(Array.from({ length: MAX_CHANGELOG_CHARS / 50_000 }, () => piece));
    expect((await fetchServerChangelog('/changelog.md', vi.fn(async () => response) as never))?.length).toBe(MAX_CHANGELOG_CHARS);
  });

  it('reads multi-byte characters that are split between two pieces', async () => {
    const bytes = encoder.encode('Zahnärztin – prüfen ✓');
    const { response } = streamedResponse(Array.from(bytes, (byte) => Uint8Array.of(byte))); // one byte at a time
    expect(await fetchServerChangelog('/changelog.md', vi.fn(async () => response) as never)).toBe('Zahnärztin – prüfen ✓');
  });
});

describe('loadBundledChangelog', () => {
  it('reads the changelog this build was made with', async () => {
    expect(parseChangelog(await loadBundledChangelog()).length).toBeGreaterThan(0);
  });
});
