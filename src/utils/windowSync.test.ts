import { describe, expect, it } from 'vitest';
import type { AppState, Task } from '../types/index.ts';
import { moveBetween } from './listOrder.ts';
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
  const task = (id: string, title: string, updated: number, more: Partial<Task> = {}) => ({ id, title, updatedAt: at(updated), listId: 'all', categoryIds: [], steps: [], order: 0, ...more }) as unknown as Task;
  const list = (id: string, more: Partial<Entry> = {}) => ({ id, name: id, order: 0, ...more }) as unknown as Data['lists'][number];
  const named = (id: string) => ({ id, name: id }) as never;

  /** One task that both windows changed, joined */
  const joinTask = (old: Task, mine: Task, theirs: Task) => mergeAppData({ ...empty, tasks: [old] }, { ...empty, tasks: [mine] }, { ...empty, tasks: [theirs] }).tasks[0];

  it('keeps both changes when the windows changed different details of a task, whichever was later', () => {
    const old = task('a', 'Old', 1);
    for (const [mine, theirs] of [[3, 2], [2, 3], [2, 2]]) {
      expect(joinTask(old, task('a', 'mine', mine), task('a', 'Old', theirs, { notes: 'theirs' }))).toEqual(task('a', 'mine', Math.max(mine, theirs), { notes: 'theirs' }));
    }
    expect(joinTask({ ...old, notes: 'x' }, { ...old, notes: undefined, updatedAt: at(2) }, task('a', 'theirs', 3, { notes: 'x' }))).toEqual(task('a', 'theirs', 3));
  });

  it('takes the later change when both changed the same detail of a task, and this window\'s when the times do not tell', () => {
    const old = task('a', 'Old', 1);
    expect(joinTask(old, task('a', 'mine', 3), task('a', 'theirs', 4))).toEqual(task('a', 'theirs', 4));
    expect(joinTask(old, task('a', 'mine', 4), task('a', 'theirs', 3))).toEqual(task('a', 'mine', 4));
    expect(joinTask(old, task('a', 'mine', 3), task('a', 'theirs', 3)).title).toBe('mine');
    expect(joinTask(old, old, task('a', 'theirs', 0)).title).toBe('theirs'); // changed there only: the times do not matter
  });

  it('takes a task whole when it is not known what the windows started from', () => {
    const joined = mergeAppData(empty, { ...empty, tasks: [task('a', 'mine', 3, { notes: 'mine' })] }, { ...empty, tasks: [task('a', 'theirs', 4)] });
    expect(joined.tasks).toEqual([task('a', 'theirs', 4)]);
  });

  it('keeps details that depend on each other together', () => {
    const [monday, friday] = [new Date(2026, 11, 7), new Date(2026, 11, 11)];
    // The day is moved there, the day and its time are removed here (later): no time without a day
    expect(joinTask(task('a', 'a', 1, { dueDate: monday, dueTime: 540 }), task('a', 'a', 3), task('a', 'a', 2, { dueDate: friday, dueTime: 540 }))).toEqual(task('a', 'a', 3));
    // A fixed reminder here, a "remind before" there: never both
    const reminder = joinTask(task('a', 'a', 1), task('a', 'a', 2, { reminder: monday }), task('a', 'a', 3, { remindBefore: 10 }));
    expect([reminder.reminder, reminder.remindBefore]).toEqual([undefined, 10]);
    const repeat = joinTask(task('a', 'a', 1), task('a', 'a', 3, { repeat: 'weekly', repeatInterval: 2 }), task('a', 'a', 2, { repeat: 'daily', repeatDays: [1] }));
    expect([repeat.repeat, repeat.repeatInterval, repeat.repeatDays]).toEqual(['weekly', 2, undefined]);
    const myDay = joinTask(task('a', 'a', 1, { myDay: true, myDayDate: '2026-11-29' }), task('a', 'a', 1, { myDay: false }), task('a', 'a', 2, { myDay: true, myDayDate: '2026-11-30' }));
    expect([myDay.myDay, myDay.myDayDate]).toEqual([true, '2026-11-30']);
  });

  it('keeps a new time from one window on the day the other moved the task to', () => {
    const [monday, friday] = [new Date(2026, 11, 7), new Date(2026, 11, 11)];
    const old = task('a', 'a', 1, { dueDate: monday });
    for (const [timed, moved] of [[2, 3], [3, 2]]) {
      const [time, day] = [task('a', 'a', timed, { dueDate: monday, dueTime: 900 }), task('a', 'a', moved, { dueDate: friday })];
      for (const joined of [joinTask(old, time, day), joinTask(old, day, time)]) expect(joined).toMatchObject({ dueDate: friday, dueTime: 900 });
    }
    // Two different first days: the later one as it was set, not its day with the other's time
    const joined = joinTask(task('a', 'a', 1), task('a', 'a', 2, { dueDate: monday, dueTime: 900 }), task('a', 'a', 3, { dueDate: friday }));
    expect([joined.dueDate, joined.dueTime]).toEqual([friday, undefined]);
  });

  it('keeps a move to another list when the other window moved the task within the old one', () => {
    const old = task('a', 'a', 1, { listId: 'one', order: 1 });
    const [moved, shifted] = [{ ...old, listId: 'two', order: 7, updatedAt: at(2) }, { ...old, order: 2, updatedAt: at(3) }];
    expect(joinTask(old, moved, shifted)).toMatchObject({ listId: 'two', order: 7 });
    expect(joinTask(old, shifted, moved)).toMatchObject({ listId: 'two', order: 7 });
  });

  it('drops a snooze when the other window completed the task or moved its reminder, and keeps it otherwise', () => {
    const reminder = new Date(2026, 11, 7, 9);
    const old = task('a', 'a', 1, { completed: false, reminder });
    const snoozed = { ...old, snoozedUntil: new Date(2026, 11, 7, 10), updatedAt: at(3) };
    for (const [change, kept] of [[{ title: 'New' }, true], [{ completed: true }, false], [{ reminder: new Date(2026, 11, 8, 9) }, false]] as const) {
      const other = { ...old, ...change, updatedAt: at(2) };
      expect(joinTask(old, snoozed, other)).toMatchObject(change);
      expect([joinTask(old, snoozed, other), joinTask(old, other, snoozed)].map((joined) => joined.snoozedUntil !== undefined)).toEqual([kept, kept]);
    }
  });

  it('joins the tags of a task: added in either window stays, removed in either window goes', () => {
    const tagged = (updated: number, ...categoryIds: string[]) => task('a', 'a', updated, { categoryIds });
    const data = (one: Task): Data => ({ ...empty, categories: ['t', 'u', 'mine', 'theirs'].map(named), tasks: [one] });
    expect(mergeAppData(data(tagged(1, 't', 'u')), data(tagged(2, 'u', 'mine')), data(tagged(3, 't', 'u', 'theirs'))).tasks[0].categoryIds).toEqual(['u', 'mine', 'theirs']);
  });

  it('joins the steps of a task one by one', () => {
    const step = (id: string, title = id, completed = false) => ({ id, title, completed }) as Task['steps'][number];
    const stepped = (updated: number, ...steps: Task['steps']) => task('a', 'a', updated, { steps });
    const old = stepped(1, step('one'), step('two'), step('gone'), step('kept'));
    const mine = stepped(2, step('one', 'Renamed here'), step('two', 'mine'), step('new'));
    const theirs = stepped(3, step('one', 'one', true), step('two', 'theirs'), step('gone'), step('kept', 'Changed there'), step('added'));
    const joined = joinTask(old, mine, theirs).steps;
    expect(joined.map((entry) => `${entry.id}:${entry.title}:${entry.completed}`).sort()).toEqual(
      ['added:added:false', 'kept:Changed there:false', 'new:new:false', 'one:Renamed here:true', 'two:theirs:false'],
    );
    expect(ids(joinTask(old, stepped(2, ...[...old.steps].reverse()), { ...old, title: 'New', updatedAt: at(3) }).steps)).toBe('kept' + 'gone' + 'two' + 'one');
  });

  it('takes the later order of the steps when both windows moved one', () => {
    const steps = (updated: number, ...order: string[]) => task('a', 'a', updated, { steps: order.map((id) => ({ id, title: id, completed: false })) as Task['steps'] });
    const old = steps(1, 'x', 'y', 'z');
    for (const [mine, theirs, order] of [[2, 3, 'zxy'], [3, 2, 'yxz'], [3, 3, 'yxz']] as const) {
      expect(ids(joinTask(old, steps(mine, 'y', 'x', 'z'), steps(theirs, 'z', 'x', 'y')).steps)).toBe(order);
    }
  });

  it('does not fail on tasks with missing parts', () => {
    const bare = (more: object) => ({ id: 'a', updatedAt: at(2), ...more }) as unknown as Task;
    expect(joinTask(bare({}), bare({ title: 'mine', steps: null }), bare({ notes: 'theirs', steps: 'x' }))).toEqual({ id: 'a', title: 'mine', notes: 'theirs', steps: [], categoryIds: [], updatedAt: at(2) });
  });

  describe('a repeating task completed in both windows', () => {
    const next = (id: string, more: Partial<Task> = {}) => task(id, 'Water the plants', 2, { createdAt: at(2), ...more });
    const done = (updated: number, repeatSpawnedId: string) => task('a', 'Water the plants', updated, { completed: true, repeatSpawnedId });
    const old = { ...empty, tasks: [task('a', 'Water the plants', 1, { completed: false })] };
    const join = (mine: Task[], theirs: Task[]) => {
      const { tasks } = mergeAppData(old, { ...empty, tasks: mine }, { ...empty, tasks: theirs });
      return { left: tasks.map((entry) => entry.id).sort().join(' '), points: tasks.find((entry) => entry.id === 'a')?.repeatSpawnedId };
    };

    it('leaves one next occurrence', () => {
      expect(join([done(2, 'mine'), next('mine')], [done(3, 'theirs'), next('theirs')])).toEqual({ left: 'a theirs', points: 'theirs' });
      expect(join([done(3, 'mine'), next('mine')], [done(2, 'theirs'), next('theirs')])).toEqual({ left: 'a mine', points: 'mine' });
    });

    it('leaves the one that was worked on, and both if both were', () => {
      const edited = { title: 'Water the roses', updatedAt: at(5) };
      expect(join([done(2, 'mine'), next('mine', edited)], [done(3, 'theirs'), next('theirs')])).toEqual({ left: 'a mine', points: 'mine' });
      expect(join([done(2, 'mine'), next('mine', edited)], [done(3, 'theirs'), next('theirs', edited)])).toEqual({ left: 'a mine theirs', points: 'theirs' });
    });

    it('leaves the one that is still there when the other was deleted', () => {
      expect(join([done(2, 'mine'), next('mine')], [done(3, 'theirs')])).toEqual({ left: 'a mine', points: 'mine' });
      expect(join([done(2, 'mine')], [done(3, 'theirs'), next('theirs')])).toEqual({ left: 'a theirs', points: 'theirs' });
    });

    it('leaves the one that was worked on, also when the other window had just dropped it', () => {
      const base = { ...empty, tasks: [done(2, 'mine'), next('mine')] };
      const local = { ...empty, tasks: [done(2, 'mine'), next('mine', { title: 'Water the roses', updatedAt: at(5) })] };
      const incoming = { ...empty, tasks: [done(3, 'theirs'), next('theirs')] };
      for (const { tasks } of [mergeAppData(base, local, incoming), mergeAppData(base, incoming, local)]) {
        expect(tasks.map((entry) => entry.id).sort()).toEqual(['a', 'mine']);
        expect(tasks.find((entry) => entry.id === 'a')?.repeatSpawnedId).toBe('mine');
      }
    });

    it('stays the same when the join is joined again', () => {
      const [local, incoming] = [[done(2, 'mine'), next('mine')], [done(3, 'theirs'), next('theirs')]].map((tasks) => ({ ...empty, tasks }));
      const joined = mergeAppData(old, local, incoming);
      expect(mergeAppData(incoming, joined, incoming)).toEqual(joined);
      expect(mergeAppData(incoming, incoming, joined)).toEqual(joined);
    });

    it('is kept twice rather than dropped when its times can not be read', () => {
      const unreadable = { createdAt: new Date(NaN), updatedAt: new Date(NaN) };
      expect(join([done(2, 'mine'), next('mine', unreadable)], [done(3, 'theirs'), next('theirs', unreadable)]).left).toBe('a mine theirs');
    });

    it('is not mixed up with one completed in one window only', () => {
      expect(join([done(2, 'mine'), next('mine')], [{ ...old.tasks[0], notes: 'x', updatedAt: at(3) }])).toEqual({ left: 'a mine', points: 'mine' });
    });
  });

  it('keeps a move of two tasks, and of two tags, made in two windows', () => {
    const tag = (id: string, order: number, movedAt?: Date) => ({ id, name: id, order, movedAt, createdAt: at(0), updatedAt: at(0) }) as Data['categories'][number];
    const data = (a: number, d: number, tags: Data['categories']) => ({ ...empty, categories: tags, tasks: [task('a', 'a', a ? 2 : 1, { order: a }), task('b', 'b', 1, { order: 1 }), task('c', 'c', 1, { order: 2 }), task('d', 'd', d === 3 ? 1 : 3, { order: d })] });
    const base = data(0, 3, [tag('x', 0), tag('y', 1), tag('z', 2)]);
    const mine = data(1.5, 3, [tag('y', 1), tag('x', 1.5, at(2)), tag('z', 2)]);
    const theirs = data(0, 0.5, [tag('z', -1, at(1)), tag('x', 0), tag('y', 1)]);
    for (const merged of [mergeAppData(base, mine, theirs), mergeAppData(base, theirs, mine)]) {
      expect(ids([...merged.tasks].sort((one, other) => one.order - other.order))).toBe('dbac');
      expect(ids(merged.categories)).toBe('zyx');
    }
  });

  it('keeps a move made in one window when the other numbered all again at a later time', () => {
    const tag = (id: string, order: number, movedAt?: Date) => ({ id, name: id, order, movedAt, createdAt: at(0), updatedAt: at(0) }) as Data['categories'][number];
    const base = { ...empty, categories: [tag('a', 4), tag('b', 4), tag('c', 5), tag('d', 6)], tasks: [task('a', 'a', 1, { order: 4 }), task('b', 'b', 1, { order: 4 }), task('c', 'c', 1, { order: 5 }), task('d', 'd', 1, { order: 6 })] };
    const numbered = { ...empty, categories: [tag('a', 0), tag('c', 1, at(9)), tag('b', 2), tag('d', 3)], tasks: [task('a', 'a', 1, { order: 0 }), task('c', 'c', 9, { order: 1 }), task('b', 'b', 1, { order: 2 }), task('d', 'd', 1, { order: 3 })] };
    const moved = { ...base, categories: [tag('d', -1, at(5)), ...base.categories.slice(0, 3)], tasks: [...base.tasks.slice(0, 3), task('d', 'd', 5, { order: -1 })] };
    for (const merged of [mergeAppData(base, numbered, moved), mergeAppData(base, moved, numbered)]) {
      expect(ids(merged.categories)).toBe('dacb');
      expect(ids([...merged.tasks].sort((one, other) => one.order - other.order))).toBe('dacb');
    }
  });

  it('keeps both moves when one window had to make room among the same tasks', () => {
    const base = { ...empty, tasks: [task('a', 'a', 1, { order: 1 }), task('b', 'b', 1, { order: 1 }), task('c', 'c', 1, { order: 2 })] };
    const move = (minute: number, id: string, before?: string, after?: string) => {
      const orders = moveBetween(base.tasks, id, before, after);
      return { ...base, tasks: base.tasks.map((entry) => ({ ...entry, order: orders.get(entry.id) ?? entry.order, updatedAt: entry.id === id ? at(minute) : entry.updatedAt })) };
    };
    const [between, first] = [move(2, 'c', 'a', 'b'), move(3, 'b', undefined, 'a')];
    for (const merged of [mergeAppData(base, between, first), mergeAppData(base, first, between)]) {
      expect(ids([...merged.tasks].sort((one, other) => one.order - other.order))).toBe('bac');
    }
  });

  describe('two tags with the same name', () => {
    const tag = (id: string, name: string, created: number) => ({ id, name, order: created, createdAt: at(created), updatedAt: at(created) }) as Data['categories'][number];
    const tagged = (id: string, ...categoryIds: string[]) => task(id, id, 2, { categoryIds });

    it('become one, the older one, and every task keeps it', () => {
      const mine = { ...empty, categories: [tag('late', 'home ', 5)], tasks: [tagged('here', 'late')] };
      const theirs = { ...empty, categories: [tag('early', 'Home', 4)], tasks: [tagged('there', 'early'), tagged('both', 'early', 'late')] };
      for (const merged of [mergeAppData(empty, mine, theirs), mergeAppData(empty, theirs, mine)]) {
        expect(merged.categories.map((entry) => entry.id)).toEqual(['early']);
        expect(merged.tasks.map((entry) => entry.categoryIds)).toEqual([['early'], ['early'], ['early']]);
      }
    });

    it('become one also when both windows gave different tags that name', () => {
      const base = { ...empty, categories: [tag('a', 'One', 1), tag('b', 'Two', 2)], tasks: [tagged('x', 'a', 'b')] };
      const renamed = (id: string) => ({ ...base, categories: base.categories.map((entry) => (entry.id === id ? { ...entry, name: 'Same', updatedAt: at(6) } : entry)) });
      const merged = mergeAppData(base, renamed('a'), renamed('b'));
      expect(merged.categories.map((entry) => entry.id)).toEqual(['a']);
      expect(merged.tasks[0].categoryIds).toEqual(['a']);
    });

    it('leave no task without its tag when the other window already made them one', () => {
      const [early, late] = [tag('early', 'Home', 4), tag('late', 'home', 5)];
      const base = { ...empty, categories: [late] };
      const merged = mergeAppData(base, { ...base, tasks: [tagged('new', 'late')] }, { ...empty, categories: [early] });
      expect(merged.categories).toEqual([early]);
      expect(merged.tasks[0].categoryIds).toEqual(['early']);
    });

    it('are told apart from tags with another name or none', () => {
      const categories = [tag('a', 'Home', 1), tag('b', 'Homes', 1), { id: 'c' }, { id: 'd' }] as Data['categories'];
      expect(ids(mergeAppData(empty, { ...empty, categories }, empty).categories)).toBe('abcd');
    });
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
    const tag = (id: string, order: number, created = -30) => ({ id, name: id, order, updatedAt: at(-30), createdAt: at(created) }) as unknown as Data['categories'][number];
    expect(contains({ ...empty, categories: [tag('a', 0), tag('b', 1)] }, { ...empty, categories: [tag('b', -1), tag('a', 0)] })).toBe(false);
    expect(contains({ ...empty, categories: [tag('a', 0), tag('new', 0.5, 30), tag('b', 1)] }, { ...empty, categories: [tag('a', 0), tag('b', 1)] })).toBe(true);
  });

  it('is true when the order differs only by tags moved here later, and false when the cloud holds the later move', () => {
    const tag = (id: string, order: number, movedAt?: Date) => ({ id, name: id, order, updatedAt: at(-30), createdAt: at(-30), movedAt }) as unknown as Data['categories'][number];
    const order = (...categories: Data['categories']) => ({ ...empty, categories });
    expect(contains(order(tag('c', -1, at(5)), tag('a', 0), tag('b', 1)), order(tag('a', 0), tag('b', 1), tag('c', 2)))).toBe(true);
    expect(contains(order(tag('c', -1, at(5)), tag('a', 0), tag('b', 1)), order(tag('a', 0), tag('b', 1), tag('c', 2, at(6))))).toBe(false);
    expect(contains(order(tag('c', -1, at(5)), tag('a', 0), tag('b', 1)), order(tag('b', -1, at(1)), tag('a', 0), tag('c', 2)))).toBe(false); // another tag was moved there
    // "x" was moved there, "y" here later: the move of "x" is not known here
    expect(contains(order(tag('y', -1, at(6)), tag('x', 0), tag('a', 1)), order(tag('x', -1, at(5)), tag('a', 1), tag('y', 2)))).toBe(false);
  });

  it('is true when the tags were only numbered again here to make room for the moved one', () => {
    const tag = (id: string, order: number, movedAt?: Date) => ({ id, name: id, order, updatedAt: at(-30), createdAt: at(-30), movedAt }) as unknown as Data['categories'][number];
    const [local, cloud] = [[tag('a', 0), tag('c', 1, at(5)), tag('b', 2)], [tag('a', 4), tag('b', 4), tag('c', 5)]];
    expect(contains({ ...empty, categories: local }, { ...empty, categories: cloud })).toBe(true);
  });

  it('is false when a disabled preset of the cloud copy is not disabled here', () => {
    expect(contains({ ...empty, disabledBuiltInPresets: ['a'] }, { ...empty, disabledBuiltInPresets: ['a', 'b'] })).toBe(false);
    expect(contains({ ...empty, disabledBuiltInPresets: ['a', 'b'] }, { ...empty, disabledBuiltInPresets: ['b'] })).toBe(false); // re-enabled in the cloud copy
    expect(contains({ ...empty, disabledBuiltInPresets: ['b', 'a'] }, { ...empty, disabledBuiltInPresets: ['a', 'b'] })).toBe(true);
  });
});
