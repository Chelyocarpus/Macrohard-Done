import { describe, expect, it, vi } from 'vitest';
import { LAST_SEEN_VERSION_KEY } from './lastSeenVersion.ts';
import type { KeyValueStorage } from './profiles.ts';
import type { WhatsNewContent } from './whatsNew.ts';
import { announceAfterUpdate } from './whatsNewStart.ts';

function memoryStorage(initial: Record<string, string> = {}, options: { dropWrites?: boolean } = {}): KeyValueStorage & { data: Map<string, string> } {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (key) => (data.has(key) ? data.get(key)! : null),
    setItem: (key, value) => { if (!options.dropWrites) data.set(key, value); },
    removeItem: (key) => { data.delete(key); },
  };
}

const OK: WhatsNewContent = { status: 'ok', entries: [{ version: '0.2.8', date: '2026-12-03', body: '- x' }], hiddenCount: 0 };

function setup(options: { saved?: string; storage?: KeyValueStorage | null; content?: WhatsNewContent; canInterrupt?: boolean; current?: string; load?: () => Promise<WhatsNewContent> } = {}) {
  const storage = options.storage === undefined ? memoryStorage(options.saved ? { [LAST_SEEN_VERSION_KEY]: options.saved } : {}) : options.storage;
  const load = vi.fn(options.load ?? (async () => options.content ?? OK));
  const open = vi.fn();
  const run = () => announceAfterUpdate({
    storage,
    currentVersion: options.current ?? '0.2.8',
    load,
    canInterrupt: () => options.canInterrupt ?? true,
    open,
  });
  return { storage, load, open, run };
}
const saved = (storage: KeyValueStorage | null) => storage?.getItem(LAST_SEEN_VERSION_KEY);

describe('announceAfterUpdate', () => {
  it('opens What\'s new for the releases since the last one seen, and remembers the version', async () => {
    const t = setup({ saved: '0.2.6' });
    expect(await t.run()).toBe('shown');
    expect(t.open).toHaveBeenCalledWith({ kind: 'update', since: '0.2.6' });
    expect(saved(t.storage)).toBe('0.2.8');
  });

  it('shows it once: the next start on the same version does nothing', async () => {
    const t = setup({ saved: '0.2.6' });
    await t.run();
    expect(await t.run()).toBe('nothing');
    expect(t.open).toHaveBeenCalledTimes(1);
  });

  it('a first visit saves the version and shows nothing', async () => {
    const t = setup();
    expect(await t.run()).toBe('recorded');
    expect(t.open).not.toHaveBeenCalled();
    expect(t.load).not.toHaveBeenCalled();
    expect(saved(t.storage)).toBe('0.2.8');
  });

  it('does nothing on the same version, on an older one, and without storage', async () => {
    expect(await setup({ saved: '0.2.8' }).run()).toBe('nothing');
    const older = setup({ saved: '0.3.0' });
    expect(await older.run()).toBe('nothing');
    expect(saved(older.storage)).toBe('0.3.0'); // never lowered
    expect(older.open).not.toHaveBeenCalled();
    const none = setup({ storage: null });
    expect(await none.run()).toBe('nothing');
    expect(none.open).not.toHaveBeenCalled();
  });

  it('does not cover another dialog, and does not remember the version, so the next start asks again', async () => {
    const t = setup({ saved: '0.2.6', canInterrupt: false });
    expect(await t.run()).toBe('postponed');
    expect(t.open).not.toHaveBeenCalled();
    expect(saved(t.storage)).toBe('0.2.6');
  });

  it('does not remember the version when the release notes could not be read, so a later start retries', async () => {
    const t = setup({ saved: '0.2.6', content: { status: 'failed' } });
    expect(await t.run()).toBe('failed');
    expect(t.open).not.toHaveBeenCalled();
    expect(saved(t.storage)).toBe('0.2.6');
  });

  it('remembers a version that has no release notes and shows nothing', async () => {
    const t = setup({ saved: '0.2.6', content: { status: 'none' } });
    expect(await t.run()).toBe('recorded');
    expect(t.open).not.toHaveBeenCalled();
    expect(saved(t.storage)).toBe('0.2.8');
  });

  it('shows nothing when storage drops the write, instead of showing the dialog on every start', async () => {
    const t = setup({ storage: memoryStorage({ [LAST_SEEN_VERSION_KEY]: '0.2.6' }, { dropWrites: true }) });
    expect(await t.run()).toBe('nothing');
    expect(t.open).not.toHaveBeenCalled();
  });

  it('does nothing when another tab showed it while the notes were loading', async () => {
    const storage = memoryStorage({ [LAST_SEEN_VERSION_KEY]: '0.2.6' });
    const t = setup({
      storage,
      load: async () => {
        storage.setItem(LAST_SEEN_VERSION_KEY, '0.2.8'); // the other tab got there first
        return OK;
      },
    });
    expect(await t.run()).toBe('nothing');
    expect(t.open).not.toHaveBeenCalled();
  });

  it('two tabs starting at the same moment open exactly one dialog between them and leave the right version saved', async () => {
    const storage = memoryStorage({ [LAST_SEEN_VERSION_KEY]: '0.2.6' });
    const a = setup({ storage });
    const b = setup({ storage });
    const results = await Promise.all([a.run(), b.run()]);
    // The tab that finishes loading first shows it; the other sees the saved version and does nothing
    expect([...results].sort()).toEqual(['nothing', 'shown']);
    expect(a.open.mock.calls.length + b.open.mock.calls.length).toBe(1);
    expect(saved(storage)).toBe('0.2.8');
  });
});
