import { describe, expect, it } from 'vitest';
import { takeFirstLook } from './firstLook.ts';
import { isNewAccount } from './authFlow.ts';

const store = (write = true) => {
  const data = new Map<string, string>();
  return { getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => { if (write) data.set(key, value); }, removeItem: (key: string) => { data.delete(key); } };
};

describe('takeFirstLook', () => {
  it('says yes once per account', () => {
    const storage = store();
    expect(['a', 'a', 'b', 'a', 'b'].map((id) => takeFirstLook(storage, id))).toEqual([true, false, true, false, false]);
  });

  it('says no when it could not remember, so it never comes back at every start', () => {
    expect(takeFirstLook(null, 'a')).toBe(false);
    expect(takeFirstLook(store(false), 'a')).toBe(false);
    expect(takeFirstLook({ ...store(), setItem: () => { throw new Error('full'); } }, 'a')).toBe(false);
  });
});

describe('isNewAccount', () => {
  const at = (created_at?: string, last_sign_in_at?: string, confirmed_at?: string) => isNewAccount({ created_at, last_sign_in_at, confirmed_at });
  it('is the first day after the account was made or confirmed, by the server\'s times', () => {
    expect(at('2026-12-01T10:00:00Z', '2026-12-01T10:00:01Z')).toBe(true);
    expect(at('2026-12-01T10:00:00Z', '2026-12-02T10:00:00Z')).toBe(false);
    expect(at('2026-12-01T10:00:00Z', '2026-12-05T10:00:01Z', '2026-12-05T10:00:00Z')).toBe(true);
  });
  it('is no when a time is missing or unreadable', () => {
    expect([at(), at('2026-12-01T10:00:00Z'), at(undefined, '2026-12-01T10:00:00Z'), at('x', 'y')]).toEqual([false, false, false, false]);
  });
});
