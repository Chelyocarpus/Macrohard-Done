import { describe, expect, it } from 'vitest';
import { clearReturnPlace, saveReturnPlace, takeReturnPlace, type PlaceStorage } from './returnPlace.ts';

function memory(): PlaceStorage & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => { data.set(k, v); }, removeItem: (k) => { data.delete(k); } };
}
const NOW = 1_000_000;

describe('return place', () => {
  it('keeps an app place and gives it back once', () => {
    const storage = memory();
    expect(saveReturnPlace(storage, '#/list/abc', NOW)).toBe(true);
    expect(takeReturnPlace(storage, NOW + 5_000)).toBe('#/list/abc');
    expect(takeReturnPlace(storage, NOW + 6_000)).toBeNull(); // single use
    expect(storage.data.size).toBe(0);
  });

  it('does not keep what is not an app place, or is too long', () => {
    const storage = memory();
    for (const hash of ['', '#', '#/', '#access_token=x', '#error=denied', '#/add?title=x'.padEnd(300, 'x'), 'my-day']) {
      expect(saveReturnPlace(storage, hash, NOW)).toBe(false);
    }
    expect(storage.data.size).toBe(0);
  });

  it('drops an old entry (an abandoned redirect) and still removes it', () => {
    const storage = memory();
    saveReturnPlace(storage, '#/important', NOW);
    expect(takeReturnPlace(storage, NOW + 11 * 60 * 1000)).toBeNull();
    expect(storage.data.size).toBe(0);
  });

  it('does not trust a tampered or broken entry', () => {
    for (const raw of ['not json', '{"hash":5,"at":1}', `{"hash":"javascript:alert(1)","at":${NOW}}`, `{"hash":"#/x","at":"now"}`, `{"hash":"#/x","at":${NOW + 10 * 60 * 1000}}`]) {
      const storage = memory();
      storage.setItem('done-return-place', raw);
      expect(takeReturnPlace(storage, NOW)).toBeNull();
      expect(storage.data.size).toBe(0);
    }
  });

  it('never throws when storage is missing, full or blocked', () => {
    expect(saveReturnPlace(null, '#/my-day', NOW)).toBe(false);
    expect(takeReturnPlace(null, NOW)).toBeNull();
    const broken: PlaceStorage = { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('full'); }, removeItem: () => { throw new Error('blocked'); } };
    expect(saveReturnPlace(broken, '#/my-day', NOW)).toBe(false);
    expect(takeReturnPlace(broken, NOW)).toBeNull();
    expect(() => clearReturnPlace(broken)).not.toThrow();
  });

  it('clearReturnPlace forgets a kept place', () => {
    const storage = memory();
    saveReturnPlace(storage, '#/my-day', NOW);
    clearReturnPlace(storage);
    expect(takeReturnPlace(storage, NOW)).toBeNull();
  });
});
