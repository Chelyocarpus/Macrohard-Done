import { describe, expect, it } from 'vitest';
import { moveTo, moveWithin } from './listOrder.ts';

describe('moveTo', () => {
  const ids = ['a', 'b', 'c', 'd'];

  it('takes the place it is dropped on, down and up', () => {
    expect(moveTo(ids, 'a', 'c')).toEqual(['b', 'c', 'a', 'd']);
    expect(moveTo(ids, 'd', 'b')).toEqual(['a', 'd', 'b', 'c']);
    expect(moveTo(ids, 'a', 'd')).toEqual(['b', 'c', 'd', 'a']);
  });

  it('changes nothing when dropped on itself or when either is gone', () => {
    expect(moveTo(ids, 'b', 'b')).toBeNull();
    expect(moveTo(ids, 'z', 'b')).toBeNull();
    expect(moveTo(ids, 'b', 'z')).toBeNull();
    expect(moveTo([], 'a', 'b')).toBeNull();
    expect(ids).toEqual(['a', 'b', 'c', 'd']);
  });
});

describe('moveWithin', () => {
  const ids = ['a', 'b', 'c'];

  it('moves a list up one place', () => {
    expect(moveWithin(ids, 'b', -1)).toEqual(['b', 'a', 'c']);
  });

  it('moves a list down one place', () => {
    expect(moveWithin(ids, 'b', 1)).toEqual(['a', 'c', 'b']);
  });

  it('refuses to move the first list up or the last list down', () => {
    expect(moveWithin(ids, 'a', -1)).toBeNull();
    expect(moveWithin(ids, 'c', 1)).toBeNull();
  });

  it('refuses an unknown list and an empty set', () => {
    expect(moveWithin(ids, 'z', 1)).toBeNull();
    expect(moveWithin([], 'a', 1)).toBeNull();
  });

  it('does not change the array it was given', () => {
    moveWithin(ids, 'a', 1);
    expect(ids).toEqual(['a', 'b', 'c']);
  });
});
