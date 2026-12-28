import { describe, expect, it } from 'vitest';
import { LAST_SEEN_VERSION_KEY, decideOnStart, markVersionSeen, readLastSeenVersion } from './lastSeenVersion.ts';
import type { KeyValueStorage } from './profiles.ts';

function memoryStorage(initial: Record<string, string> = {}, options: { dropWrites?: boolean; throwOnWrite?: boolean; throwOnRead?: boolean } = {}): KeyValueStorage & { data: Map<string, string> } {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (key) => {
      if (options.throwOnRead) throw new Error('blocked');
      return data.has(key) ? data.get(key)! : null;
    },
    setItem: (key, value) => {
      if (options.throwOnWrite) throw new DOMException('full', 'QuotaExceededError');
      if (!options.dropWrites) data.set(key, value);
    },
    removeItem: (key) => { data.delete(key); },
  };
}

describe('readLastSeenVersion', () => {
  it('reads a saved version', () => {
    expect(readLastSeenVersion(memoryStorage({ [LAST_SEEN_VERSION_KEY]: '0.2.8' }))).toBe('0.2.8');
  });

  it('gives null for nothing saved, a value that is not a version, or storage that can not be read', () => {
    expect(readLastSeenVersion(memoryStorage())).toBeNull();
    expect(readLastSeenVersion(memoryStorage({ [LAST_SEEN_VERSION_KEY]: 'latest' }))).toBeNull();
    expect(readLastSeenVersion(memoryStorage({ [LAST_SEEN_VERSION_KEY]: '0.2.8' }, { throwOnRead: true }))).toBeNull();
  });
});

describe('decideOnStart', () => {
  it('is a first visit when nothing was saved', () => {
    expect(decideOnStart(null, '0.2.8')).toBe('first-visit');
  });

  it('shows only when the running version is newer than the last one seen', () => {
    expect(decideOnStart('0.2.6', '0.2.8')).toBe('show');
    expect(decideOnStart('0.2.9', '0.2.10')).toBe('show');
    expect(decideOnStart('0.2.8', '0.2.8')).toBe('none');
  });

  it('does nothing for an older running version (a rolled-back copy or a tab that is behind)', () => {
    expect(decideOnStart('0.3.0', '0.2.8')).toBe('none');
  });

  it('does nothing when the running version is not a version at all', () => {
    expect(decideOnStart('0.2.8', '')).toBe('none');
  });
});

describe('markVersionSeen', () => {
  it('saves the version and reports that it is there', () => {
    const storage = memoryStorage();
    expect(markVersionSeen(storage, '0.2.8')).toBe(true);
    expect(storage.data.get(LAST_SEEN_VERSION_KEY)).toBe('0.2.8');
  });

  it('moves forward', () => {
    const storage = memoryStorage({ [LAST_SEEN_VERSION_KEY]: '0.2.6' });
    expect(markVersionSeen(storage, '0.2.8')).toBe(true);
    expect(storage.data.get(LAST_SEEN_VERSION_KEY)).toBe('0.2.8');
  });

  it('never goes backwards: an older copy asking to save an older version changes nothing', () => {
    const storage = memoryStorage({ [LAST_SEEN_VERSION_KEY]: '0.3.0' });
    expect(markVersionSeen(storage, '0.2.8')).toBe(true); // already covered
    expect(storage.data.get(LAST_SEEN_VERSION_KEY)).toBe('0.3.0');
  });

  it('reports false when the browser drops the write (read-back differs)', () => {
    expect(markVersionSeen(memoryStorage({}, { dropWrites: true }), '0.2.8')).toBe(false);
  });

  it('reports false when storage is full or blocked, without throwing', () => {
    expect(markVersionSeen(memoryStorage({}, { throwOnWrite: true }), '0.2.8')).toBe(false);
    expect(markVersionSeen(memoryStorage({}, { throwOnRead: true }), '0.2.8')).toBe(false);
  });

  it('never writes a value that is not a version', () => {
    const storage = memoryStorage();
    expect(markVersionSeen(storage, 'next')).toBe(false);
    expect(storage.data.size).toBe(0);
  });
});
