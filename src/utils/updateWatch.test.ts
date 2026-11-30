import { describe, expect, it, vi } from 'vitest';
import { MIN_CHECK_INTERVAL_MS, createUpdateWatcher, fetchLatestBuildId, parseBuildId } from './updateWatch.ts';

describe('parseBuildId', () => {
  it('reads the id', () => {
    expect(parseBuildId({ id: '1764000000000' })).toBe('1764000000000');
  });

  it('gives null for anything that is not a usable id', () => {
    for (const value of [null, undefined, 'text', 5, [], {}, { id: '' }, { id: 5 }, { id: 'x'.repeat(101) }]) {
      expect(parseBuildId(value)).toBeNull();
    }
  });
});

describe('fetchLatestBuildId', () => {
  const answer = (body: unknown, ok = true) => vi.fn(async () => ({ ok, json: async () => body }) as Response);

  it('returns the current build id and skips the browser cache', async () => {
    const fetcher = answer({ id: 'b2' });
    expect(await fetchLatestBuildId('/version.json', fetcher as never)).toBe('b2');
    expect(fetcher).toHaveBeenCalledWith('/version.json', expect.objectContaining({ cache: 'no-store' }));
  });

  it('gives null (unknown) for a server error, a page that is not JSON, or being offline', async () => {
    expect(await fetchLatestBuildId('/version.json', answer({ id: 'b2' }, false) as never)).toBeNull();
    expect(await fetchLatestBuildId('/version.json', vi.fn(async () => ({ ok: true, json: async () => { throw new SyntaxError('<html>'); } }) as unknown as Response) as never)).toBeNull();
    expect(await fetchLatestBuildId('/version.json', vi.fn(async () => { throw new TypeError('offline'); }) as never)).toBeNull();
  });

  it('gives up when there is no answer in time', async () => {
    const hanging = vi.fn((_url: string, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
    }));
    expect(await fetchLatestBuildId('/version.json', hanging as never, 20)).toBeNull();
  });
});

describe('update watcher', () => {
  function setup(latest: () => Promise<string | null>, running = 'b1') {
    let time = 1_000_000;
    const onNewVersion = vi.fn();
    const fetchLatest = vi.fn(latest);
    const watcher = createUpdateWatcher({ running, fetchLatest, onNewVersion, now: () => time });
    return { watcher, fetchLatest, onNewVersion, advance: (ms: number) => { time += ms; } };
  }

  it('announces a build that differs from the running one', async () => {
    const { watcher, onNewVersion } = setup(async () => 'b2');
    await watcher.check();
    expect(onNewVersion).toHaveBeenCalledTimes(1);
  });

  it('stays quiet when the build is the same', async () => {
    const { watcher, onNewVersion } = setup(async () => 'b1');
    await watcher.check();
    expect(onNewVersion).not.toHaveBeenCalled();
  });

  it('stays quiet when the answer is unknown, and asks again later', async () => {
    let answer: string | null = null;
    const { watcher, onNewVersion, advance } = setup(async () => answer);
    await watcher.check();
    expect(onNewVersion).not.toHaveBeenCalled();
    answer = 'b2';
    advance(MIN_CHECK_INTERVAL_MS);
    await watcher.check();
    expect(onNewVersion).toHaveBeenCalledTimes(1);
  });

  it('does not ask again within the minimum interval, even after an unknown answer', async () => {
    const { watcher, fetchLatest, advance } = setup(async () => null);
    await watcher.check();
    advance(MIN_CHECK_INTERVAL_MS - 1);
    await watcher.check();
    expect(fetchLatest).toHaveBeenCalledTimes(1);
    advance(1);
    await watcher.check();
    expect(fetchLatest).toHaveBeenCalledTimes(2);
  });

  it('does not start a second check while one is running', async () => {
    let finish: (value: string | null) => void = () => {};
    const { watcher, fetchLatest, onNewVersion, advance } = setup(() => new Promise((resolve) => { finish = resolve; }));
    const first = watcher.check();
    advance(MIN_CHECK_INTERVAL_MS * 2);
    await watcher.check();
    expect(fetchLatest).toHaveBeenCalledTimes(1);
    finish('b2');
    await first;
    expect(onNewVersion).toHaveBeenCalledTimes(1);
  });

  it('announces once, and stops asking, after a new version was found', async () => {
    const { watcher, fetchLatest, onNewVersion, advance } = setup(async () => 'b2');
    await watcher.check();
    advance(MIN_CHECK_INTERVAL_MS);
    await watcher.check();
    expect(onNewVersion).toHaveBeenCalledTimes(1);
    expect(fetchLatest).toHaveBeenCalledTimes(1);
  });

  it('does nothing without a running build id (a development server)', async () => {
    const { watcher, fetchLatest } = setup(async () => 'b2', '');
    await watcher.check();
    expect(fetchLatest).not.toHaveBeenCalled();
  });

  it('survives a fetch function that throws', async () => {
    const { watcher, onNewVersion } = setup(async () => { throw new Error('boom'); });
    await expect(watcher.check()).resolves.toBeUndefined();
    expect(onNewVersion).not.toHaveBeenCalled();
  });
});
