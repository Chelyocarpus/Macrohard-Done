import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { forgetShown, noteShown, readShown } from './pushShown.ts';

/** The notes the app and the service worker leave each other about reminders they have shown */
const NOW = Date.parse('2026-12-28T12:00:00.000Z');
const HOUR = 3_600_000;
let notes: Map<string, Response>;

beforeEach(() => {
  notes = new Map();
  const cache = {
    put: async (address: URL, response: Response) => { notes.set(address.href, response); },
    keys: async () => [...notes.keys()].map((url) => ({ url })),
    delete: async (address: URL | { url: string }) => notes.delete('url' in address ? address.url : address.href),
  };
  vi.stubGlobal('caches', { has: async () => true, open: async () => cache });
  vi.stubGlobal('window', { location: { href: 'https://done.example/app/' } });
});
afterEach(() => { vi.unstubAllGlobals(); });

describe('notes of shown reminders', () => {
  it('keeps every one of the 500 a profile can have', async () => {
    await noteShown('default', Object.fromEntries(Array.from({ length: 500 }, (_, index) => [`task ${index}`, NOW])));
    expect(await readShown('default')).toHaveLength(500);
    expect(await readShown('work')).toEqual([]);
  });

  it('forgets a note only when a push for it can no longer arrive', async () => {
    await noteShown('default', { old: NOW - 25 * HOUR, recent: NOW - 2 * HOUR });
    await forgetShown(await readShown('default'), NOW);
    expect(await readShown('default')).toEqual([{ profileId: 'default', taskId: 'recent', time: NOW - 2 * HOUR }]);
  });

  it('does not fail when the browser has no such storage', async () => {
    vi.stubGlobal('caches', undefined);
    await noteShown('default', { a: NOW });
    await forgetShown([{ profileId: 'default', taskId: 'a', time: 1 }], NOW);
    expect(await readShown('default')).toEqual([]);
  });
});
