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

describe('loadBundledChangelog', () => {
  it('reads the changelog this build was made with', async () => {
    expect(parseChangelog(await loadBundledChangelog()).length).toBeGreaterThan(0);
  });
});
