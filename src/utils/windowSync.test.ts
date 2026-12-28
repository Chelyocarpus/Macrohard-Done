import { describe, expect, it } from 'vitest';
import type { AppState, Task } from '../types/index.ts';
import { containsAll, joinItems, mergeAppData } from './windowSync.ts';

const at = (minute: number) => new Date(2026, 10, 30, 9, minute);
type Data = Pick<AppState, 'tasks' | 'lists' | 'listGroups' | 'categories' | 'customTimePresets' | 'disabledBuiltInPresets'>;
const empty: Data = { tasks: [], lists: [], listGroups: [], categories: [], customTimePresets: [], disabledBuiltInPresets: [] };
type Entry = { id: string; name?: string; color?: string; order?: number; groupId?: string | null; updatedAt?: Date; movedAt?: Date };
const names = (items: readonly Entry[]) => items.map((entry) => `${entry.id}:${entry.name ?? ''}`).join(' ');
const ids = (items: readonly { id: string }[]) => items.map((entry) => entry.id).join('');
const entries = (...all: string[]): Entry[] => all.map((id) => ({ id, name: id }));

describe('joinItems', () => {
  it('keeps what either window added, once, and does not change its inputs', () => {
    const [mine, theirs] = [entries('a', 'mine'), entries('a', 'theirs')];
    expect(joinItems(entries('a'), mine, theirs).map((entry) => entry.id)).toEqual(['a', 'mine', 'theirs']);
    expect([mine.length, theirs.length]).toEqual([2, 2]);
    expect(joinItems([], [], [])).toEqual([]);
  });

  it('keeps one of two items with the same id', () => {
    expect(ids(joinItems(entries('a'), entries('a', 'b', 'a', 'b'), entries('b', 'b', 'a')))).toHaveLength(2);
  });

  it('keeps a change made in one window only, whatever the times say', () => {
    const base = [{ id: 'a', name: 'Old', updatedAt: at(5) }];
    const changed = [{ id: 'a', name: 'New', updatedAt: at(1) }];
    expect(names(joinItems(base, changed, base))).toBe('a:New');
    expect(names(joinItems(base, base, changed))).toBe('a:New');
  });

  it('keeps both changes when the windows changed different details of one item', () => {
    const base = [{ id: 'a', name: 'Old', color: 'red', order: 0 }];
    const joined = joinItems<Entry>(base, [{ ...base[0], name: 'New', updatedAt: at(1) }], [{ ...base[0], color: 'blue', order: 3, updatedAt: at(2), movedAt: at(3) }]);
    expect(joined).toEqual([{ id: 'a', name: 'New', color: 'blue', order: 3, updatedAt: at(2), movedAt: at(3) }]);
  });

  it('takes the later change when both changed the same detail, and this window\'s when the times do not tell', () => {
    const join = (mine?: Date, theirs?: Date) =>
      names(joinItems<Entry>([{ id: 'a', name: 'Old' }], [{ id: 'a', name: 'mine', updatedAt: mine }], [{ id: 'a', name: 'theirs', updatedAt: theirs }]));
    expect(join(at(1), at(2))).toBe('a:theirs');
    expect(join(at(2), at(1))).toBe('a:mine');
    expect(join(at(2), at(2))).toBe('a:mine');
    expect(join()).toBe('a:mine');
    expect(join(at(2), new Date('nonsense'))).toBe('a:mine');
    expect(join(new Date('nonsense'), at(1))).toBe('a:theirs');
  });

  it('decides about the place by the time of the move, not by that of another edit', () => {
    const base = [{ id: 'a', name: 'Old', order: 0 }];
    const joined = joinItems<Entry>(base, [{ id: 'a', name: 'mine', order: 1, updatedAt: at(9), movedAt: at(1) }], [{ id: 'a', name: 'theirs', order: 2, updatedAt: at(1), movedAt: at(2) }]);
    expect(joined[0]).toMatchObject({ name: 'mine', order: 2 });
  });

  it('does not bring back what one window deleted, also when the other moved or renamed it', () => {
    const base = entries('a', 'b');
    const moved = [{ id: 'a', name: 'a' }, { id: 'b', name: 'New', order: 4, updatedAt: at(2), movedAt: at(2) }];
    expect(ids(joinItems<Entry>(base, moved, entries('a')))).toBe('a');
    expect(ids(joinItems<Entry>(base, entries('a'), moved))).toBe('a');
  });

  it('uses the order of the window that put the items in order, the later one if both did', () => {
    const base = entries('a', 'b', 'c');
    const order = (sequence: string, movedAt?: Date): Entry[] => [...sequence].map((id, place) => ({ id, name: id, movedAt: place === 0 ? movedAt : undefined }));
    expect(ids(joinItems(base, base, order('cabx')))).toBe('cabx');
    expect(ids(joinItems(base, order('caxb'), base))).toBe('caxb');
    expect(ids(joinItems(base, order('bacm'), order('cabt')))).toBe('bacmt');
    expect(ids(joinItems(base, order('bacm', at(1)), order('cabt', at(2))))).toBe('cabtm');
    expect(ids(joinItems(base, order('cb'), order('abc')))).toBe('cb'); // moved here and "a" deleted here
  });
});

describe('mergeAppData', () => {
  const task = (id: string, title: string, updated: number, more: Partial<Task> = {}) => ({ id, title, updatedAt: at(updated), listId: 'all', categoryIds: [], order: 0, ...more }) as unknown as Task;
  const list = (id: string, more: Partial<Entry> = {}) => ({ id, name: id, order: 0, ...more }) as unknown as Data['lists'][number];
  const named = (id: string) => ({ id, name: id }) as never;

  it('takes a task whole: the one changed last if both changed it', () => {
    const base = { ...empty, tasks: [task('a', 'Old', 1)] };
    const join = (mine: Task, theirs: Task) => mergeAppData(base, { ...empty, tasks: [mine] }, { ...empty, tasks: [theirs] }).tasks[0];
    expect(join(task('a', 'mine', 3), task('a', 'Old', 2, { notes: 'theirs' }))).toEqual(task('a', 'mine', 3));
    expect(join(task('a', 'mine', 3), task('a', 'theirs', 4))).toEqual(task('a', 'theirs', 4));
    expect(join(base.tasks[0], task('a', 'theirs', 0)).title).toBe('theirs');
  });

  it('keeps a task that one window changed and the other deleted, with its list, and drops the untouched ones', () => {
    const base = { ...empty, lists: [list('l')], tasks: [task('edited', 'Old', 1, { listId: 'l' }), task('moved', 'x', 1, { listId: 'l' })] };
    const mine = { ...base, tasks: [task('edited', 'New', 2, { listId: 'l' }), task('moved', 'x', 1, { listId: 'l', order: 7 })] };
    for (const merged of [mergeAppData(base, mine, empty), mergeAppData(base, empty, mine)]) {
      expect(ids(merged.tasks)).toBe('edited');
      expect(ids(merged.lists)).toBe('l');
    }
    expect(mergeAppData(base, { ...base, lists: [list('l', { name: 'New' })] }, empty).lists).toEqual([]); // nothing in it to keep
  });

  it('leaves nothing that points at a deleted group or tag', () => {
    const base = { ...empty, lists: [list('l')], listGroups: [named('g')], categories: [named('t'), named('u')], tasks: [task('a', 'a', 1)] };
    const mine = { ...base, lists: [list('l', { groupId: 'g', movedAt: at(2) })], tasks: [task('a', 'a', 2, { categoryIds: ['t', 'u'] })] };
    const merged = mergeAppData(base, mine, { ...base, listGroups: [], categories: [named('u')] });
    expect(merged.lists[0].groupId).toBeNull();
    expect(merged.tasks[0].categoryIds).toEqual(['u']);
  });

  it('takes each built-in preset from the window that switched it', () => {
    const presets = (...disabledBuiltInPresets: string[]) => ({ ...empty, disabledBuiltInPresets });
    expect(mergeAppData(presets('a', 'b'), presets('b', 'mine'), presets('a', 'theirs')).disabledBuiltInPresets.sort()).toEqual(['mine', 'theirs']);
  });
});

describe('containsAll', () => {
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

  it('is true when the order differs only by tags moved here later, and false when the cloud holds the later move', () => {
    const tag = (id: string, movedAt?: Date) => ({ id, name: id, updatedAt: at(-30), createdAt: at(-30), movedAt }) as unknown as Data['categories'][number];
    const order = (...categories: Data['categories']) => ({ ...empty, categories });
    expect(contains(order(tag('c', at(5)), tag('a'), tag('b')), order(tag('a'), tag('b'), tag('c')))).toBe(true);
    expect(contains(order(tag('c', at(5)), tag('a'), tag('b')), order(tag('a'), tag('b'), tag('c', at(6))))).toBe(false);
    expect(contains(order(tag('c', at(5)), tag('a'), tag('b')), order(tag('b', at(1)), tag('a'), tag('c')))).toBe(false); // another tag was moved there
  });

  it('is false when a disabled preset of the cloud copy is not disabled here', () => {
    expect(contains({ ...empty, disabledBuiltInPresets: ['a'] }, { ...empty, disabledBuiltInPresets: ['a', 'b'] })).toBe(false);
    expect(contains({ ...empty, disabledBuiltInPresets: ['a', 'b'] }, { ...empty, disabledBuiltInPresets: ['b'] })).toBe(false); // re-enabled in the cloud copy
    expect(contains({ ...empty, disabledBuiltInPresets: ['b', 'a'] }, { ...empty, disabledBuiltInPresets: ['a', 'b'] })).toBe(true);
  });
});
