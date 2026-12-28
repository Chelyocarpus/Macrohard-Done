import { describe, expect, it } from 'vitest';
import type { AppState, Task } from '../types/index.ts';
import { containsAll, mergeAppData, mergeById } from './windowSync.ts';

const at = (minute: number) => new Date(2026, 10, 30, 9, minute);
const item = (id: string, title: string, minute?: number) => ({ id, title, updatedAt: minute === undefined ? undefined : at(minute) });

describe('mergeById', () => {
  it('keeps what only one copy has', () => {
    const merged = mergeById([item('a', 'A')], [item('b', 'B')]);
    expect(merged.map((entry) => entry.id)).toEqual(['a', 'b']);
  });

  it('keeps this copy\'s order and puts the other copy\'s new items after it', () => {
    const merged = mergeById([item('c', 'C'), item('a', 'A')], [item('b', 'B'), item('a', 'A')]);
    expect(merged.map((entry) => entry.id)).toEqual(['c', 'a', 'b']);
  });

  it('takes the version changed last', () => {
    const merged = mergeById([item('a', 'old', 1)], [item('a', 'new', 2)]);
    expect(merged[0].title).toBe('new');
    expect(mergeById([item('a', 'mine', 5)], [item('a', 'theirs', 2)])[0].title).toBe('mine');
  });

  it('keeps this copy when the times are equal, missing or unreadable', () => {
    expect(mergeById([item('a', 'mine', 3)], [item('a', 'theirs', 3)])[0].title).toBe('mine');
    expect(mergeById([item('a', 'mine')], [item('a', 'theirs')])[0].title).toBe('mine');
    expect(mergeById([item('a', 'mine', 3)], [{ id: 'a', title: 'theirs', updatedAt: new Date('nonsense') }])[0].title).toBe('mine');
    expect(mergeById([{ id: 'a', title: 'mine', updatedAt: new Date('nonsense') }], [item('a', 'theirs', 1)])[0].title).toBe('theirs');
  });

  it('never repeats an id, even when a copy holds it twice', () => {
    const merged = mergeById([item('a', 'A1')], [item('b', 'B1'), item('b', 'B2'), item('a', 'A2')]);
    expect(merged.map((entry) => entry.id)).toEqual(['a', 'b']);
    expect(merged[1].title).toBe('B1');
  });

  it('handles empty copies and does not change its inputs', () => {
    const local = [item('a', 'A')];
    const incoming = [item('b', 'B')];
    expect(mergeById([], [])).toEqual([]);
    expect(mergeById(local, [])).toEqual(local);
    expect(mergeById([], incoming)).toEqual(incoming);
    mergeById(local, incoming);
    expect(local).toHaveLength(1);
    expect(incoming).toHaveLength(1);
  });
});

describe('mergeAppData', () => {
  const empty = { tasks: [], lists: [], listGroups: [], categories: [], customTimePresets: [], disabledBuiltInPresets: [] };
  const task = (id: string, updated: number) => ({ id, title: id, updatedAt: at(updated) }) as unknown as Task;

  it('joins every kind of data', () => {
    const merged = mergeAppData(
      { ...empty, tasks: [task('mine', 1)], disabledBuiltInPresets: ['later-today'] },
      { ...empty, tasks: [task('theirs', 1)], disabledBuiltInPresets: ['later-today', 'tomorrow'] },
    );
    expect(merged.tasks.map((entry) => entry.id)).toEqual(['mine', 'theirs']);
    expect(merged.disabledBuiltInPresets).toEqual(['later-today', 'tomorrow']);
  });
});

describe('containsAll', () => {
  type Data = Pick<AppState, 'tasks' | 'lists' | 'listGroups' | 'categories' | 'customTimePresets' | 'disabledBuiltInPresets'>;
  const empty: Data = { tasks: [], lists: [], listGroups: [], categories: [], customTimePresets: [], disabledBuiltInPresets: [] };
  // Tasks are made after the last sync (minute 0) unless said otherwise
  const SINCE = at(0).getTime();
  const contains = (local: Data, cloud: Data) => containsAll(local, cloud, SINCE);
  const task = (id: string, updated: number, created = 30) => ({ id, title: id, updatedAt: at(updated), createdAt: at(created) }) as unknown as Task;
  const list = (id: string, name: string) => ({ id, name }) as unknown as Data['lists'][number];

  it('is true when everything of the cloud copy is here and at least as new', () => {
    expect(contains({ ...empty, tasks: [task('a', 2), task('b', 1)] }, { ...empty, tasks: [task('a', 1)] })).toBe(true);
    expect(contains({ ...empty, tasks: [task('a', 1)] }, { ...empty, tasks: [task('a', 1)] })).toBe(true);
    expect(contains(empty, empty)).toBe(true);
  });

  it('is false when a task of the cloud copy is missing here or is newer there', () => {
    expect(contains({ ...empty, tasks: [task('a', 1)] }, { ...empty, tasks: [task('a', 1), task('b', 1)] })).toBe(false);
    expect(contains({ ...empty, tasks: [task('a', 1)] }, { ...empty, tasks: [task('a', 2)] })).toBe(false);
  });

  it('is false when a task here that the cloud copy lacks is older than the last sync (the other window deleted it)', () => {
    expect(contains({ ...empty, tasks: [task('a', 1), task('gone', 1, -30)] }, { ...empty, tasks: [task('a', 1)] })).toBe(false);
    expect(contains({ ...empty, tasks: [task('a', 1), task('new', 1, 30)] }, { ...empty, tasks: [task('a', 1)] })).toBe(true);
  });

  it('is false when a creation time cannot be read', () => {
    const noTime = { id: 'x', title: 'x', updatedAt: at(1) } as unknown as Task;
    expect(contains({ ...empty, tasks: [noTime] }, empty)).toBe(false);
  });

  it('is false when a list differs in any way, and true when it is identical', () => {
    expect(contains({ ...empty, lists: [list('l', 'Old name')] }, { ...empty, lists: [list('l', 'New name')] })).toBe(false);
    expect(contains({ ...empty, lists: [list('l', 'Same')] }, { ...empty, lists: [list('l', 'Same')] })).toBe(true);
  });

  it('is false when the tags are in another order there, and true when only new ones were added here', () => {
    const tag = (id: string, created = -30) => ({ id, name: id, updatedAt: at(-30), createdAt: at(created) }) as unknown as Data['categories'][number];
    expect(contains({ ...empty, categories: [tag('a'), tag('b')] }, { ...empty, categories: [tag('b'), tag('a')] })).toBe(false);
    expect(contains({ ...empty, categories: [tag('a'), tag('new', 30), tag('b')] }, { ...empty, categories: [tag('a'), tag('b')] })).toBe(true);
  });

  it('is false when a disabled preset of the cloud copy is not disabled here', () => {
    expect(contains({ ...empty, disabledBuiltInPresets: ['a'] }, { ...empty, disabledBuiltInPresets: ['a', 'b'] })).toBe(false);
    expect(contains({ ...empty, disabledBuiltInPresets: ['a', 'b'] }, { ...empty, disabledBuiltInPresets: ['b'] })).toBe(false); // re-enabled in the cloud copy
    expect(contains({ ...empty, disabledBuiltInPresets: ['b', 'a'] }, { ...empty, disabledBuiltInPresets: ['a', 'b'] })).toBe(true);
  });
});
