import { describe, expect, it } from 'vitest';
import type { KeyValueStorage } from './profiles.ts';
import { WELCOME_DISMISSED_KEY, dismissWelcome, isWelcomeDismissalEvent, isWelcomeDismissed, shouldShowWelcome } from './welcome.ts';

function memoryStorage(initial: Record<string, string> = {}, options: { dropWrites?: boolean; throwOnWrite?: boolean; throwOnRead?: boolean } = {}): KeyValueStorage & { data: Map<string, string> } {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (key) => {
      if (options.throwOnRead) throw new Error('blocked');
      return data.has(key) ? data.get(key)! : null;
    },
    setItem: (key, value) => {
      if (options.throwOnWrite) throw new Error('quota exceeded');
      if (!options.dropWrites) data.set(key, value);
    },
    removeItem: (key) => { data.delete(key); },
  };
}

describe('isWelcomeDismissed', () => {
  it('is false on a device that never dismissed it, and true after', () => {
    const storage = memoryStorage();
    expect(isWelcomeDismissed(storage)).toBe(false);
    dismissWelcome(storage);
    expect(isWelcomeDismissed(storage)).toBe(true);
  });

  it('treats an odd saved value as not dismissed', () => {
    expect(isWelcomeDismissed(memoryStorage({ [WELCOME_DISMISSED_KEY]: 'yes' }))).toBe(false);
    expect(isWelcomeDismissed(memoryStorage({ [WELCOME_DISMISSED_KEY]: '' }))).toBe(false);
  });

  it('never throws: no storage, or storage that refuses to be read, means not dismissed', () => {
    expect(isWelcomeDismissed(null)).toBe(false);
    expect(isWelcomeDismissed(memoryStorage({}, { throwOnRead: true }))).toBe(false);
  });
});

describe('dismissWelcome', () => {
  it('saves the choice and says so', () => {
    const storage = memoryStorage();
    expect(dismissWelcome(storage)).toBe(true);
    expect(storage.data.get(WELCOME_DISMISSED_KEY)).toBe('1');
  });

  it('is safe to repeat', () => {
    const storage = memoryStorage();
    expect(dismissWelcome(storage)).toBe(true);
    expect(dismissWelcome(storage)).toBe(true);
    expect(storage.data.size).toBe(1);
  });

  it('reports false, and does not throw, when storage is full or blocked', () => {
    expect(dismissWelcome(memoryStorage({}, { throwOnWrite: true }))).toBe(false);
    expect(dismissWelcome(memoryStorage({}, { throwOnRead: true }))).toBe(false);
    expect(dismissWelcome(null)).toBe(false);
  });

  it('reports false when the browser accepts the write but drops it', () => {
    const storage = memoryStorage({}, { dropWrites: true });
    expect(dismissWelcome(storage)).toBe(false);
    expect(isWelcomeDismissed(storage)).toBe(false);
  });
});

describe('isWelcomeDismissalEvent', () => {
  it('recognises another window saving the dismissal', () => {
    expect(isWelcomeDismissalEvent({ key: WELCOME_DISMISSED_KEY, newValue: '1' })).toBe(true);
  });

  it('ignores other keys, other values, and a cleared storage (null key)', () => {
    expect(isWelcomeDismissalEvent({ key: 'todo-clone-data', newValue: '1' })).toBe(false);
    expect(isWelcomeDismissalEvent({ key: WELCOME_DISMISSED_KEY, newValue: null })).toBe(false);
    expect(isWelcomeDismissalEvent({ key: WELCOME_DISMISSED_KEY, newValue: '0' })).toBe(false);
    expect(isWelcomeDismissalEvent({ key: null, newValue: null })).toBe(false);
  });
});

describe('shouldShowWelcome', () => {
  const fresh = { view: 'my-day', tagFiltered: false, taskCount: 0, dismissed: false };

  it('shows on a brand-new, empty My Day', () => {
    expect(shouldShowWelcome(fresh)).toBe(true);
  });

  it('stays away once dismissed', () => {
    expect(shouldShowWelcome({ ...fresh, dismissed: true })).toBe(false);
  });

  it('stays away from every other page', () => {
    for (const view of ['important', 'planned', 'all', 'search', 'settings', 'list', 'category']) {
      expect(shouldShowWelcome({ ...fresh, view })).toBe(false);
    }
  });

  it('stays away when the profile has tasks anywhere, even if My Day itself is empty', () => {
    expect(shouldShowWelcome({ ...fresh, taskCount: 1 })).toBe(false);
  });

  it('stays away while a tag filter is what empties the page', () => {
    expect(shouldShowWelcome({ ...fresh, tagFiltered: true })).toBe(false);
  });
});
