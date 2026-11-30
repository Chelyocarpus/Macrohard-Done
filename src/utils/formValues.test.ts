import { describe, expect, it } from 'vitest';
import { differingKeys, valuesDiffer } from './formValues.ts';

describe('differingKeys', () => {
  it('names the values that differ', () => {
    expect(differingKeys({ a: 1, b: 2, c: [1, 2] }, { a: 1, b: 3, c: [2, 1] })).toEqual(['b']);
    expect(differingKeys({ a: 1 }, { a: 1 })).toEqual([]);
  });
});

describe('valuesDiffer', () => {
  it('is false for the same values', () => {
    expect(valuesDiffer({ title: 'a', important: false }, { title: 'a', important: false })).toBe(false);
  });

  it('sees a changed value', () => {
    expect(valuesDiffer({ title: 'b' }, { title: 'a' })).toBe(true);
  });

  it('compares dates by time', () => {
    expect(valuesDiffer({ due: new Date(1000) }, { due: new Date(1000) })).toBe(false);
    expect(valuesDiffer({ due: new Date(1000) }, { due: new Date(2000) })).toBe(true);
  });

  it('counts a value against nothing as different, and nothing against nothing as the same', () => {
    expect(valuesDiffer({ notes: undefined }, { notes: undefined })).toBe(false);
    expect(valuesDiffer({ notes: 'x' }, { notes: undefined })).toBe(true);
    expect(valuesDiffer({ due: new Date(1) }, { due: undefined })).toBe(true);
  });

  it('compares lists by their members in any order', () => {
    expect(valuesDiffer({ days: [3, 1, 2] }, { days: [1, 2, 3] })).toBe(false);
    expect(valuesDiffer({ days: [1, 2] }, { days: [1, 2, 3] })).toBe(true);
  });
});
