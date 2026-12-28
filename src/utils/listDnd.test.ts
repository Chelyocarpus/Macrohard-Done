import { describe, expect, it } from 'vitest';
import { groupIdFromOrderId, groupOrderId, resolveListDrop, rowToReplace, UNGROUP_TARGET_ID } from './listDnd.ts';

describe('rowToReplace', () => {
  // A short row, a tall one (an open group) and another short one
  const rows = [{ id: 'short', top: 100, bottom: 130 }, { id: 'tall', top: 130, bottom: 430 }, { id: 'last', top: 430, bottom: 460 }];

  it('stays in its own place until it is half over a neighbour', () => {
    expect(rowToReplace(rows, 'short', { top: 100, bottom: 130 })).toBe('short');
    expect(rowToReplace(rows, 'last', { top: 285, bottom: 315 })).toBe('last');
    expect(rowToReplace(rows, 'last', { top: 275, bottom: 305 })).toBe('tall');
  });

  it('lets a tall row pass a short one after half of the short one, not after its own height', () => {
    expect(rowToReplace(rows, 'tall', { top: 140, bottom: 440 })).toBe('tall');
    expect(rowToReplace(rows, 'tall', { top: 150, bottom: 450 })).toBe('last');
    expect(rowToReplace(rows, 'tall', { top: 110, bottom: 410 })).toBe('short');
  });

  it('takes the first or last place when dragged past all rows, and passes several at once', () => {
    expect(rowToReplace(rows, 'last', { top: -50, bottom: -20 })).toBe('short');
    expect(rowToReplace(rows, 'short', { top: 900, bottom: 930 })).toBe('last');
  });

  it('is nothing for a row that is not there', () => {
    expect(rowToReplace(rows, 'gone', { top: 0, bottom: 10 })).toBeNull();
    expect(rowToReplace([], 'gone', { top: 0, bottom: 10 })).toBeNull();
  });
});

describe('groupOrderId', () => {
  it('can be told apart from lists and from the drop target of a group heading', () => {
    expect(groupIdFromOrderId(groupOrderId('g1'))).toBe('g1');
    expect(groupIdFromOrderId('group-g1')).toBeNull();
    expect(groupIdFromOrderId('some-list')).toBeNull();
  });
});

const lists = [
  { id: 'a', groupId: null },
  { id: 'b', groupId: 'g1' },
  { id: 'c', groupId: 'g1' },
  { id: 'd', groupId: undefined },
];

describe('resolveListDrop', () => {
  it('takes a list out of its group when dropped on the ungroup target', () => {
    expect(resolveListDrop({ activeId: 'b', overId: UNGROUP_TARGET_ID, lists })).toEqual({ kind: 'group', groupId: null });
  });

  it('puts a grouped list next to a row of another group, before it when dropped on its upper half', () => {
    expect(resolveListDrop({ activeId: 'a', overId: 'b', lists, activeCenterY: 10, overCenterY: 20 })).toEqual({
      kind: 'position', groupId: 'g1', beforeListId: 'b', afterListId: undefined,
    });
  });

  it('puts it after the row when dropped on the lower half, and ungrouped rows count as group null', () => {
    expect(resolveListDrop({ activeId: 'b', overId: 'a', lists, activeCenterY: 30, overCenterY: 20 })).toEqual({
      kind: 'position', groupId: null, beforeListId: undefined, afterListId: 'a',
    });
    expect(resolveListDrop({ activeId: 'b', overId: 'd', lists, activeCenterY: 30, overCenterY: 20 })?.kind).toBe('position');
  });

  it('uses the gap between rows as given', () => {
    expect(resolveListDrop({ activeId: 'a', overId: 'drop-group-g1-1', overData: { type: 'position', groupId: 'g1', afterListId: 'b' }, lists })).toEqual({
      kind: 'position', groupId: 'g1', beforeListId: undefined, afterListId: 'b',
    });
  });

  it('does nothing when dropped next to itself or on itself', () => {
    expect(resolveListDrop({ activeId: 'b', overId: 'x', overData: { type: 'position', groupId: 'g1', afterListId: 'b' }, lists })).toBeNull();
    expect(resolveListDrop({ activeId: 'b', overId: 'b', lists })).toBeNull();
  });

  it('moves to the end of a group on its heading, and out of groups on the ungrouped area', () => {
    expect(resolveListDrop({ activeId: 'a', overId: 'group-g1', lists })).toEqual({ kind: 'group', groupId: 'g1' });
    expect(resolveListDrop({ activeId: 'b', overId: 'group-null', lists })).toEqual({ kind: 'group', groupId: null });
  });

  it('ignores unknown lists and targets', () => {
    expect(resolveListDrop({ activeId: 'zzz', overId: 'a', lists })).toBeNull();
    expect(resolveListDrop({ activeId: 'a', overId: 'zzz', lists })).toBeNull();
  });
});
