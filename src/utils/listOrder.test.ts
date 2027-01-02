import { describe, expect, it } from 'vitest';
import { inOrder, moveBetween, moveTo, moveWithin } from './listOrder.ts';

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

describe('moveBetween', () => {
  const items = (...orders: number[]) => orders.map((order, index) => ({ id: 'abcdefgh'[index], order }));
  const moved = (...args: Parameters<typeof moveBetween>) => Object.fromEntries(moveBetween(...args));

  it('gives the moved item a number between its neighbours, or past the first or last', () => {
    expect(moved(items(0, 1, 2, 3), 'd', 'a', 'b')).toEqual({ d: 0.5 });
    expect(moved(items(0, 1, 2, 3), 'a', 'c', 'd')).toEqual({ a: 2.5 });
    expect(moved(items(0, 1, 2), 'c', undefined, 'a')).toEqual({ c: -1 });
    expect(moved(items(0, 1, 2), 'a', 'c', undefined)).toEqual({ a: 3 });
  });

  it('changes nothing when it is already between them, alone or gone', () => {
    expect(moved(items(0, 1, 2), 'b', 'a', 'c')).toEqual({});
    expect(moved(items(0), 'a', undefined, undefined)).toEqual({});
    expect(moved(items(0, 1), 'z', 'a', 'b')).toEqual({});
  });

  it('looks for room among the hidden items between the two neighbours', () => {
    expect(moved(items(0, 1, 1, 2), 'd', 'a', 'c')).toEqual({ d: 0.5 }); // b and c have the same number
    expect(moved(items(0, 1, 1, 1), 'a', 'b', undefined)).toEqual({ a: 2 });
  });

  it('moves no more of the next ones than it needs to make room', () => {
    expect(moved(items(5, 5, 7), 'c', 'a', 'b')).toEqual({ c: 6, b: 7 });
    expect(moved(items(5, 5, 8, 9), 'd', 'a', 'b')).toEqual({ d: 6, b: 7 });
    expect(moved(items(5, 5, 5, 8, 9), 'e', 'a', 'b')).toEqual({ e: 5.75, b: 6.5, c: 7.25 });
    expect(moved(items(0, 0, 1), 'c', 'a', 'b')).toEqual({ c: 1, b: 2 }); // the moved one is in it, also with the number it had
    expect(moved(items(1, 1 + Number.EPSILON, 7), 'c', 'a', 'b')).toEqual({ c: 2, b: 3 });
  });

  it('numbers all again when the numbers are too large to go on from', () => {
    expect(moved(items(0, 1e300), 'a', 'b', undefined)).toEqual({ b: 0, a: 1 });
    expect(moved(items(-Number.MAX_VALUE, Number.MAX_VALUE, Number.MAX_VALUE), 'c', 'a', 'b')).toEqual({ a: 0, c: 1, b: 2 });
  });

  it('follows one of the neighbours when they are not in that order any more', () => {
    for (const id of ['a', 'b', 'c', 'd']) {
      const others = ['a', 'b', 'c', 'd'].filter((other) => other !== id);
      expect(moveBetween(items(0, 1, 2, 3), id, others[2], others[0]).has(id)).toBe(true);
    }
  });
});

describe('inOrder', () => {
  it('sorts by number, and equal numbers the same way everywhere', () => {
    const [a, b, c] = [{ id: 'a', order: 2 }, { id: 'b', order: 1 }, { id: 'c', order: 1 }];
    expect(inOrder([a, c, b])).toEqual([b, c, a]);
    expect(inOrder([b, a, c])).toEqual([b, c, a]);
    expect(inOrder([])).toEqual([]);
  });

  it('numbers all by their place when one has no usable number', () => {
    const items = [{ id: 'x' }, { id: 'a', order: 0 }, { id: 'b', order: Number.NaN }];
    expect(inOrder(items)).toEqual([{ id: 'x', order: 0 }, { id: 'a', order: 1 }, { id: 'b', order: 2 }]);
    expect(items[0]).toEqual({ id: 'x' });
    // A number so large that nothing fits after it is not usable either: a new one could not go last
    expect(inOrder([{ id: 'b', order: 0 }, { id: 'a', order: 1e300 }])).toEqual([{ id: 'b', order: 0 }, { id: 'a', order: 1 }]);
  });
});
