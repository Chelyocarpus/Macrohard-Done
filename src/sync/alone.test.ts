import { afterEach, describe, expect, it, vi } from 'vitest';
import { alone } from './alone.ts';

afterEach(() => { vi.unstubAllGlobals(); });

describe('one window at a time', () => {
  it('runs under the lock of its profile, and hands on the result or the failure without a second run', async () => {
    const names: string[] = [];
    vi.stubGlobal('navigator', { locks: { request: async (name: string, _options: unknown, work: () => unknown) => { names.push(name); return work(); } } });
    expect(await alone('p1', async () => 'done')).toBe('done');
    const fails = vi.fn(async () => { throw new Error('inside'); });
    await expect(alone('p2', fails)).rejects.toThrow('inside');
    expect(fails).toHaveBeenCalledOnce();
    expect(names).toEqual(['macrohard-done-sync:p1', 'macrohard-done-sync:p2']);
  });

  it('runs all the same without locks, and when another window never lets go', async () => {
    vi.stubGlobal('navigator', {});
    expect(await alone('p', async () => 'no locks')).toBe('no locks');
    vi.stubGlobal('navigator', { locks: { request: async () => { throw new DOMException('waited too long', 'TimeoutError'); } } });
    const work = vi.fn(async () => 'without it');
    expect(await alone('p', work)).toBe('without it');
    expect(work).toHaveBeenCalledOnce();
  });
});
