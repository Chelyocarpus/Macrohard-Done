import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Two windows of the app share one localStorage. Each "window" here is a store built on the same fake storage; the
// other window's save is written straight into that storage (the browser then tells this window, which calls adoptStoredData).
function makeFakeStorage() {
  const data = new Map<string, string>();
  const state = { full: false };
  const storage = {
    getItem: (key: string) => (data.has(key) ? data.get(key)! : null),
    setItem: (key: string, value: string) => { if (state.full) throw new Error('quota exceeded'); data.set(key, value); },
    removeItem: (key: string) => { data.delete(key); },
    clear: () => data.clear(),
    key: () => null,
    length: 0,
  };
  return { storage, data, state };
}

async function freshStore() {
  vi.resetModules();
  const fake = makeFakeStorage();
  vi.stubGlobal('localStorage', fake.storage);
  const { useTaskStore } = await import('./taskStore.ts');
  const { STORAGE_KEY } = await import('../utils/storage.ts');
  await vi.advanceTimersByTimeAsync(1000);
  return { useTaskStore, STORAGE_KEY, ...fake };
}

const stamp = '2026-11-30T09:00:00.000Z';
const savedTask = (id: string, title: string, updatedAt = stamp) => ({
  id, title, completed: false, listId: 'all', createdAt: stamp, updatedAt, order: 0,
});
const otherWindowSave = (overrides: Record<string, unknown> = {}) => JSON.stringify({
  tasks: [], lists: [], listGroups: [], categories: [], customTimePresets: [], disabledBuiltInPresets: [], ...overrides,
});

describe('following another window of the app', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

  it('shows what the other window saved, and writes nothing itself', async () => {
    const { useTaskStore, STORAGE_KEY, data } = await freshStore();
    const theirs = otherWindowSave({ tasks: [savedTask('t1', 'Added in the other window')] });
    data.set(STORAGE_KEY, theirs);

    const result = useTaskStore.getState().adoptStoredData();

    expect(result).toBe('adopted');
    expect(useTaskStore.getState().tasks.map((task) => task.title)).toEqual(['Added in the other window']);
    await vi.advanceTimersByTimeAsync(5000);
    expect(data.get(STORAGE_KEY)).toBe(theirs); // following is not saving
  });

  it('an older window no longer overwrites the newer save with its next edit', async () => {
    const { useTaskStore, STORAGE_KEY, data } = await freshStore();
    useTaskStore.getState().addTask('Mine');
    useTaskStore.getState().flushPendingSave();
    const mine = JSON.parse(data.get(STORAGE_KEY)!);

    // The other window saves its own copy plus a new task
    data.set(STORAGE_KEY, JSON.stringify({ ...mine, tasks: [...mine.tasks, savedTask('t1', 'Shared into the other window')] }));
    useTaskStore.getState().adoptStoredData();
    useTaskStore.getState().addTask('Mine, later');
    await vi.advanceTimersByTimeAsync(1000);

    const titles = JSON.parse(data.get(STORAGE_KEY)!).tasks.map((task: { title: string }) => task.title).sort();
    expect(titles).toEqual(['Mine', 'Mine, later', 'Shared into the other window']);
  });

  it('joins both copies when a change here is still waiting to be saved, and saves the join', async () => {
    const { useTaskStore, STORAGE_KEY, data } = await freshStore();
    useTaskStore.getState().addTask('Typed here a moment ago'); // saved only after a short wait
    data.set(STORAGE_KEY, otherWindowSave({ tasks: [savedTask('t1', 'Saved by the other window')] }));

    const result = useTaskStore.getState().adoptStoredData();

    expect(result).toBe('merged');
    expect(useTaskStore.getState().tasks.map((task) => task.title).sort()).toEqual(['Saved by the other window', 'Typed here a moment ago']);
    await vi.advanceTimersByTimeAsync(1000);
    expect(JSON.parse(data.get(STORAGE_KEY)!).tasks).toHaveLength(2);
  });

  it('still joins instead of replacing when this window\'s own save failed (storage full)', async () => {
    const { useTaskStore, STORAGE_KEY, data, state } = await freshStore();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    state.full = true;
    useTaskStore.getState().addTask('Could not be saved');
    await vi.advanceTimersByTimeAsync(1000); // the save runs and fails: nothing is waiting any more
    state.full = false;
    data.set(STORAGE_KEY, otherWindowSave({ tasks: [savedTask('t1', 'Saved by the other window')] }));

    expect(useTaskStore.getState().adoptStoredData()).toBe('merged');
    expect(useTaskStore.getState().tasks.map((task) => task.title).sort()).toEqual(['Could not be saved', 'Saved by the other window']);
    await vi.advanceTimersByTimeAsync(1000);
    expect(JSON.parse(data.get(STORAGE_KEY)!).tasks).toHaveLength(2); // and the join is saved now that storage works
  });

  describe('an order changed in the other window', () => {
    const tag = (id: string, order: number, movedAt?: string) => ({ id, name: id, color: '#ff0000', order, createdAt: stamp, updatedAt: stamp, movedAt });
    const group = (id: string, order: number) => ({ id, name: id, order, collapsed: false, createdAt: stamp });
    const before = { categories: [tag('a', 0), tag('b', 1), tag('c', 2)], listGroups: [group('x', 0), group('y', 1)] };
    const after = { categories: [tag('c', -1, '2026-11-30T09:00:00.000Z'), tag('a', 0), tag('b', 1)], listGroups: [group('x', 1), group('y', 0)] };
    async function opened() {
      const window = await freshStore();
      window.data.set(window.STORAGE_KEY, otherWindowSave(before));
      window.useTaskStore.getState().adoptStoredData();
      const { getState } = window.useTaskStore;
      const orders = () => ({
        tags: getState().categories.map((entry) => entry.id).join(''),
        groups: [...getState().listGroups].sort((one, two) => one.order - two.order).map((entry) => entry.id).join(''),
      });
      return { ...window, orders };
    }

    it('is kept when something else is still waiting to be saved here', async () => {
      const { useTaskStore, STORAGE_KEY, data, orders } = await opened();
      useTaskStore.getState().addTask('Typed here a moment ago');
      data.set(STORAGE_KEY, otherWindowSave(after));

      expect(useTaskStore.getState().adoptStoredData()).toBe('merged');
      expect(orders()).toEqual({ tags: 'cab', groups: 'yx' });
      await vi.advanceTimersByTimeAsync(1000);
      const saved = JSON.parse(data.get(STORAGE_KEY)!);
      expect(saved.categories.map((entry: { id: string }) => entry.id)).toEqual(['c', 'a', 'b']);
      expect(saved.tasks).toHaveLength(1);
    });

    it('is joined with a tag moved here that is still waiting to be saved', async () => {
      const { useTaskStore, STORAGE_KEY, data, orders } = await opened();
      useTaskStore.getState().moveCategory('b', 'a');
      data.set(STORAGE_KEY, otherWindowSave({ ...after, categories: [...after.categories, tag('new', 2)] }));

      expect(useTaskStore.getState().adoptStoredData()).toBe('merged');
      expect(orders()).toEqual({ tags: 'bcanew', groups: 'yx' }); // both moved tags are in front; the groups were not touched here
    });
  });

  describe('a list, group or tag changed in both windows at once', () => {
    const list = (id: string, more: Record<string, unknown> = {}) => ({ id, name: id, order: 0, isSystem: false, taskCount: 0, groupId: null, createdAt: stamp, ...more });
    const group = (id: string, order: number) => ({ id, name: id, order, collapsed: false, createdAt: stamp });
    const tag = (id: string) => ({ id, name: id, createdAt: stamp, updatedAt: stamp });
    const start = { lists: [list('shop'), list('work', { order: 1 })], listGroups: [group('x', 0), group('y', 1)], categories: [tag('a'), tag('b')] };
    async function opened() {
      const window = await freshStore();
      window.data.set(window.STORAGE_KEY, otherWindowSave(start));
      window.useTaskStore.getState().adoptStoredData();
      const state = () => window.useTaskStore.getState();
      const names = () => state().lists.filter((entry) => !entry.isSystem).map((entry) => entry.name).sort();
      return { ...window, state, names, setFull: (full: boolean) => { window.state.full = full; }, saveElsewhere: (more: Record<string, unknown>) => window.data.set(window.STORAGE_KEY, otherWindowSave({ ...start, ...more })) };
    }

    it('keeps a new name from there and a new list from here', async () => {
      const { state, names, saveElsewhere, data, STORAGE_KEY } = await opened();
      state().addList('New here');
      saveElsewhere({ lists: [list('shop', { name: 'Groceries' }), start.lists[1]] });
      expect(state().adoptStoredData()).toBe('merged');
      expect(names()).toEqual(['Groceries', 'New here', 'work']);
      await vi.advanceTimersByTimeAsync(1000);
      expect(JSON.parse(data.get(STORAGE_KEY)!).lists.map((entry: { name: string }) => entry.name)).toEqual(expect.arrayContaining(['Groceries', 'New here', 'work']));
    });

    it('takes the later of two names, also after an earlier save that failed', async () => {
      const { state, names, saveElsewhere } = await opened();
      state().updateList('shop', { name: 'Mine' });
      state().updateGroup('x', { name: 'Mine' });
      saveElsewhere({
        lists: [list('shop', { name: 'Theirs', updatedAt: '2099-01-01T00:00:00.000Z' }), start.lists[1]],
        listGroups: [{ ...group('x', 0), name: 'Theirs', updatedAt: '2001-01-01T00:00:00.000Z' }, group('y', 1)],
      });
      state().adoptStoredData();
      expect(names()).toEqual(['Theirs', 'work']);
      expect(state().listGroups[0].name).toBe('Mine');
    });

    it('does not count saving an unchanged name as a change', async () => {
      const { state } = await opened();
      const before = state().lists.find((entry) => entry.id === 'shop');
      state().updateList('shop', { name: 'shop' });
      expect(state().lists.find((entry) => entry.id === 'shop')).toBe(before);
    });

    it('keeps both moves when each window moved another list, and another group', async () => {
      const { state, saveElsewhere } = await opened();
      const before = { lists: ['a', 'b', 'c', 'd'].map((id, order) => list(id, { order })), listGroups: ['p', 'q', 'r', 's'].map((id, order) => group(id, order)) };
      saveElsewhere(before);
      state().adoptStoredData();
      state().moveListToPosition('d', null, 'a');
      state().moveGroup('s', 'p');
      const movedAt = '2001-01-01T00:00:00.000Z'; // what moveListToPosition and moveGroup make of it there
      saveElsewhere({ lists: before.lists.map((item) => (item.id === 'a' ? { ...item, order: 2.5, movedAt } : item)), listGroups: before.listGroups.map((item) => (item.id === 'p' ? { ...item, order: 2.5, movedAt } : item)) });
      expect(state().adoptStoredData()).toBe('merged');
      expect(state().getListsInGroup(null).map((entry) => entry.id)).toEqual(['d', 'b', 'c', 'a']);
      expect(state().getGroupedLists().flatMap(({ group: entry }) => (entry ? [entry.id] : []))).toEqual(['s', 'q', 'r', 'p']);
    });

    it('leaves a tag or group deleted there deleted when it was only put in order here', async () => {
      const { state, saveElsewhere } = await opened();
      state().moveCategory('b', 'a');
      state().moveGroup('y', 'x');
      saveElsewhere({ categories: [tag('a')], listGroups: [group('x', 0)] });
      state().adoptStoredData();
      expect(state().categories.map((entry) => entry.id)).toEqual(['a']);
      expect(state().listGroups.map((entry) => entry.id)).toEqual(['x']);
    });

    it('does not bring back something added and deleted there between two saves, while the change here still waits', async () => {
      const { state, names, saveElsewhere } = await opened();
      state().addList('New here');
      saveElsewhere({ lists: [...start.lists, list('brief')] });
      state().adoptStoredData();
      expect(names()).toContain('brief');
      saveElsewhere({});
      expect(state().adoptStoredData()).toBe('merged');
      expect(names()).toEqual(['New here', 'shop', 'work']);
    });

    it('takes in a save it was not told about before writing its own', async () => {
      const { state, names, saveElsewhere, data, STORAGE_KEY } = await opened();
      state().addList('New here');
      saveElsewhere({ lists: [list('shop', { name: 'Groceries' }), start.lists[1]] });
      await vi.advanceTimersByTimeAsync(1000); // no report from the browser: only this window's own save runs
      expect(names()).toEqual(['Groceries', 'New here', 'work']);
      expect(JSON.parse(data.get(STORAGE_KEY)!).lists.map((entry: { name: string }) => entry.name)).toEqual(expect.arrayContaining(['Groceries', 'New here']));
    });

    it('does not undo a removal of all data that it was not told about yet, but saves if no report comes', async () => {
      const { state, data, STORAGE_KEY } = await opened();
      state().addList('New here');
      await vi.advanceTimersByTimeAsync(250);
      data.delete(STORAGE_KEY);
      await vi.advanceTimersByTimeAsync(100); // the save was due
      expect(data.has(STORAGE_KEY)).toBe(false);
      await vi.advanceTimersByTimeAsync(500);
      expect(data.has(STORAGE_KEY)).toBe(true);

      state().addList('Another');
      data.delete(STORAGE_KEY);
      state().flushPendingSave(); // the window is hidden, then closed
      state().flushPendingSave();
      expect(data.has(STORAGE_KEY)).toBe(false);
      state().stopSaving(); // what the report does
      await vi.advanceTimersByTimeAsync(5000);
      expect(data.has(STORAGE_KEY)).toBe(false);
    });

    it('still saves its own change when the other save cannot be joined, and writes once', async () => {
      const { useTaskStore, state, saveElsewhere, data, STORAGE_KEY } = await opened();
      const { CORRUPT_BACKUP_KEY } = await import('../utils/storage.ts');
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const { adoptStoredData } = state();
      useTaskStore.setState({ adoptStoredData: () => { throw new Error('cannot be joined'); } });
      state().addList('New here');
      saveElsewhere({ lists: [list('theirs')] });
      await vi.advanceTimersByTimeAsync(1000);
      expect(data.get(STORAGE_KEY)).toContain('New here');
      expect(data.get(CORRUPT_BACKUP_KEY)).toContain('theirs');
      useTaskStore.setState({ adoptStoredData });

      state().addList('Second');
      saveElsewhere({});
      const written = vi.spyOn(localStorage, 'setItem');
      await vi.advanceTimersByTimeAsync(5000);
      expect(written.mock.calls.filter(([key]) => key === STORAGE_KEY)).toHaveLength(1);
    });

    it('joins a save with parts that are not lists', async () => {
      const { state, names, saveElsewhere } = await opened();
      state().addList('New here');
      saveElsewhere({ disabledBuiltInPresets: null, customTimePresets: 'x', listGroups: 3 });
      expect(state().adoptStoredData()).toBe('merged');
      expect(names()).toEqual(['New here', 'shop', 'work']);
      expect([state().disabledBuiltInPresets, state().customTimePresets]).toEqual([[], []]);
    });

    it('tries again when the write after a join fails', async () => {
      const { state, saveElsewhere, data, STORAGE_KEY, setFull } = await opened();
      vi.spyOn(console, 'error').mockImplementation(() => {});
      state().addList('New here');
      saveElsewhere({ lists: [...start.lists, list('theirs')] });
      setFull(true);
      await vi.advanceTimersByTimeAsync(350);
      expect(data.get(STORAGE_KEY)).not.toContain('New here');
      setFull(false);
      await vi.advanceTimersByTimeAsync(1000);
      expect(data.get(STORAGE_KEY)).toMatch(/New here.*theirs|theirs.*New here/);
    });

    it('lets a group deleted here win over an earlier move of its list there', async () => {
      const { state, saveElsewhere } = await opened();
      saveElsewhere({ lists: [list('shop', { groupId: 'x' })] });
      state().adoptStoredData();
      state().deleteGroup('x');
      saveElsewhere({ lists: [list('shop', { groupId: 'y', movedAt: '2001-01-01T00:00:00.000Z' })] });
      state().adoptStoredData();
      expect(state().lists.find((entry) => entry.id === 'shop')?.groupId).toBeNull();
    });

    it('keeps the times of changes and moves in the saved data and in a backup', async () => {
      const { state, data, STORAGE_KEY } = await opened();
      const { parseBackup } = await import('../utils/backup.ts');
      state().updateList('shop', { name: 'Groceries' });
      state().moveListToPosition('shop', null, undefined, 'work');
      state().moveGroup('y', 'x');
      state().moveCategory('b', 'a');
      state().flushPendingSave();
      data.set(STORAGE_KEY, `${data.get(STORAGE_KEY)!} `); // read back as another window's save
      state().adoptStoredData();
      const parsed = parseBackup(state().exportBackup());
      if (!parsed.ok) throw new Error(parsed.error);
      for (const saved of [state(), parsed.data]) {
        const shop = saved.lists.find((entry) => entry.id === 'shop')!;
        expect([shop.updatedAt, shop.movedAt, saved.listGroups.find((entry) => entry.id === 'y')?.movedAt, saved.categories[0].movedAt].every((time) => time instanceof Date)).toBe(true);
        expect(saved.categories[1].movedAt).toBeUndefined();
      }
    });
  });

  it('keeps the newer version of a task that both windows changed', async () => {
    const { useTaskStore, STORAGE_KEY, data } = await freshStore();
    data.set(STORAGE_KEY, otherWindowSave({ tasks: [savedTask('t1', 'Old title', '2026-11-30T09:00:00.000Z')] }));
    useTaskStore.getState().adoptStoredData();
    useTaskStore.getState().updateTask('t1', { title: 'Edited here' });
    data.set(STORAGE_KEY, otherWindowSave({ tasks: [savedTask('t1', 'Edited there, long ago', '2020-01-01T00:00:00.000Z')] }));

    useTaskStore.getState().adoptStoredData();

    expect(useTaskStore.getState().tasks.find((task) => task.id === 't1')?.title).toBe('Edited here');
  });

  it('does nothing when storage holds nothing or text that cannot be read', async () => {
    const { useTaskStore, STORAGE_KEY, data } = await freshStore();
    useTaskStore.getState().addTask('Keep me');
    useTaskStore.getState().flushPendingSave();

    data.delete(STORAGE_KEY);
    expect(useTaskStore.getState().adoptStoredData()).toBe('ignored');
    data.set(STORAGE_KEY, '{"tasks": [');
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(useTaskStore.getState().adoptStoredData()).toBe('ignored');
    data.set(STORAGE_KEY, '[]');
    expect(useTaskStore.getState().adoptStoredData()).toBe('ignored');

    expect(useTaskStore.getState().tasks.map((task) => task.title)).toEqual(['Keep me']);
  });

  describe('before syncing (settle)', () => {
    it('saves what waits, and takes in what the other window saved without a word from the browser', async () => {
      const { useTaskStore, STORAGE_KEY, data } = await freshStore();
      useTaskStore.getState().addTask('Waiting here');
      data.set(STORAGE_KEY, otherWindowSave({ tasks: [savedTask('b', 'Saved there')] }));
      expect(useTaskStore.getState().settle()).toBe(true);
      expect(useTaskStore.getState().tasks.map((task) => task.title).sort()).toEqual(['Saved there', 'Waiting here']);
      expect((JSON.parse(data.get(STORAGE_KEY)!) as { tasks: unknown[] }).tasks).toHaveLength(2);
    });

    it('says no while the data can not be saved, and once saving has stopped', async () => {
      const { useTaskStore, state } = await freshStore();
      const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
      useTaskStore.getState().addTask('Not saved');
      state.full = true;
      expect(useTaskStore.getState().settle()).toBe(false);
      state.full = false;
      expect(useTaskStore.getState().settle()).toBe(true);
      useTaskStore.getState().stopSaving();
      expect(useTaskStore.getState().settle()).toBe(false);
      quiet.mockRestore();
    });
  });

  it('does nothing once saving is frozen (the page is about to reload)', async () => {
    const { useTaskStore, STORAGE_KEY, data } = await freshStore();
    useTaskStore.getState().addTask('Before');
    useTaskStore.getState().flushPendingSave();
    expect(useTaskStore.getState().removeAllData().status).toBe('ok');
    data.set(STORAGE_KEY, otherWindowSave({ tasks: [savedTask('t1', 'Late arrival')] }));

    expect(useTaskStore.getState().adoptStoredData()).toBe('ignored');
    expect(useTaskStore.getState().tasks.map((task) => task.title)).toEqual(['Before']);
  });

  it('moves to My Day when the open list was deleted in the other window, and keeps the view otherwise', async () => {
    const { useTaskStore, STORAGE_KEY, data } = await freshStore();
    useTaskStore.getState().addList('Work');
    useTaskStore.getState().flushPendingSave();
    const work = useTaskStore.getState().lists.find((list) => list.name === 'Work')!;
    useTaskStore.getState().setView('list', work.id);
    // (moving to the list is still waiting to be saved here: a waiting save that holds no data change must not matter)

    data.set(STORAGE_KEY, JSON.stringify({ ...JSON.parse(data.get(STORAGE_KEY)!), tasks: [savedTask('t1', 'New')] }));
    useTaskStore.getState().adoptStoredData();
    expect(useTaskStore.getState().currentView).toBe('list');
    expect(useTaskStore.getState().currentListId).toBe(work.id);

    const without = JSON.parse(data.get(STORAGE_KEY)!);
    without.lists = without.lists.filter((list: { id: string }) => list.id !== work.id);
    data.set(STORAGE_KEY, JSON.stringify(without));
    useTaskStore.getState().adoptStoredData();
    expect(useTaskStore.getState().currentView).toBe('my-day');
    expect(useTaskStore.getState().currentListId).toBeUndefined();
  });

  it('takes the other window\'s data when the only waiting save here is a move to another list', async () => {
    const { useTaskStore, STORAGE_KEY, data } = await freshStore();
    useTaskStore.getState().addTask('Deleted in the other window');
    useTaskStore.getState().flushPendingSave();
    useTaskStore.getState().setView('important'); // saved soon, but it holds no change to the data
    data.set(STORAGE_KEY, otherWindowSave({ tasks: [] }));

    const result = useTaskStore.getState().adoptStoredData();

    expect(result).toBe('adopted');
    expect(useTaskStore.getState().tasks).toHaveLength(0); // the deleted task does not come back
  });

  it('joins when a data change is waiting even if a move to another list came after it', async () => {
    const { useTaskStore, STORAGE_KEY, data } = await freshStore();
    useTaskStore.getState().addTask('Typed here');
    useTaskStore.getState().setView('important');
    data.set(STORAGE_KEY, otherWindowSave({ tasks: [savedTask('t1', 'There')] }));

    expect(useTaskStore.getState().adoptStoredData()).toBe('merged');
    expect(useTaskStore.getState().tasks).toHaveLength(2);
  });

  it('keeps what both windows changed in one task, and saves it', async () => {
    const { useTaskStore, STORAGE_KEY, data } = await freshStore();
    data.set(STORAGE_KEY, otherWindowSave({ tasks: [savedTask('t1', 'Old', '2026-11-30T09:00:00.000Z')] }));
    useTaskStore.getState().adoptStoredData();
    useTaskStore.getState().updateTask('t1', { notes: 'Edited here, a moment ago' });
    data.set(STORAGE_KEY, otherWindowSave({ tasks: [savedTask('t1', 'Edited there, later', '2099-01-01T00:00:00.000Z')] }));

    expect(useTaskStore.getState().adoptStoredData()).toBe('merged');
    const both = { title: 'Edited there, later', notes: 'Edited here, a moment ago' };
    expect(useTaskStore.getState().tasks.find((task) => task.id === 't1')).toMatchObject(both);
    await vi.advanceTimersByTimeAsync(1000);
    expect(JSON.parse(data.get(STORAGE_KEY)!).tasks[0]).toMatchObject(both);
  });

  it('completing one repeating task in both windows leaves one next occurrence', async () => {
    const { useTaskStore, STORAGE_KEY, data } = await freshStore();
    const open = { ...savedTask('t1', 'Water the plants'), repeat: 'daily', dueDate: stamp };
    data.set(STORAGE_KEY, otherWindowSave({ tasks: [open] }));
    useTaskStore.getState().adoptStoredData();
    useTaskStore.getState().toggleTask('t1');
    const later = '2099-01-01T00:00:00.000Z';
    data.set(STORAGE_KEY, otherWindowSave({ tasks: [
      { ...open, completed: true, repeatSpawnedId: 'next', updatedAt: later },
      { ...open, id: 'next', dueDate: '2099-01-02T00:00:00.000Z', createdAt: later, updatedAt: later },
    ] }));

    expect(useTaskStore.getState().adoptStoredData()).toBe('merged');
    expect(useTaskStore.getState().tasks.map((task) => task.id).sort()).toEqual(['next', 't1']);
  });

  it.each([['as it was made', false, ['t1']], ['worked on', true, ['next', 't1']]])('undoing a completion that another window made too: its next occurrence, %s', async (_name, edited, left) => {
    const { useTaskStore, STORAGE_KEY, data } = await freshStore();
    const { useToastStore } = await import('./toastStore.ts');
    const open = { ...savedTask('t1', 'Water the plants'), repeat: 'daily', dueDate: stamp };
    data.set(STORAGE_KEY, otherWindowSave({ tasks: [open] }));
    useTaskStore.getState().adoptStoredData();
    useTaskStore.getState().toggleTask('t1');
    const undo = useToastStore.getState().toasts.at(-1)!.action!.onClick;
    const later = '2099-01-01T00:00:00.000Z';
    data.set(STORAGE_KEY, otherWindowSave({ tasks: [
      { ...open, completed: true, repeatSpawnedId: 'next', updatedAt: later },
      { ...open, id: 'next', createdAt: later, updatedAt: edited ? '2099-01-01T00:05:00.000Z' : later },
    ] }));
    useTaskStore.getState().adoptStoredData();

    undo();
    const { tasks } = useTaskStore.getState();
    expect(tasks.map((task) => task.id).sort()).toEqual(left);
    expect(tasks.find((task) => task.id === 't1')).toMatchObject({ completed: false, repeatSpawnedId: undefined });
  });

  it('an open tag that became one with its namesake stays open', async () => {
    const { useTaskStore, STORAGE_KEY, data } = await freshStore();
    const mine = useTaskStore.getState().addCategory('Home');
    useTaskStore.setState({ currentView: 'category', currentCategoryId: mine.id });
    data.set(STORAGE_KEY, otherWindowSave({ categories: [{ id: 'theirs', name: 'home', createdAt: '2020-01-01T00:00:00.000Z', updatedAt: '2020-01-01T00:00:00.000Z' }] }));
    useTaskStore.getState().adoptStoredData();
    expect(useTaskStore.getState().categories.map((tag) => tag.id)).toEqual(['theirs']);
    expect(useTaskStore.getState()).toMatchObject({ currentView: 'category', currentCategoryId: 'theirs' });
  });

  it('a tag made with the same name in both windows stays on the tasks of both after a restart', async () => {
    const { useTaskStore, STORAGE_KEY, data } = await freshStore();
    const mine = useTaskStore.getState().addCategory('Home');
    useTaskStore.getState().addTask('Here', 'all', { categoryIds: [mine.id] });
    data.set(STORAGE_KEY, otherWindowSave({
      categories: [{ id: 'theirs', name: 'home', createdAt: stamp, updatedAt: stamp }],
      tasks: [{ ...savedTask('t1', 'There'), categoryIds: ['theirs'] }],
    }));
    useTaskStore.getState().adoptStoredData();
    await vi.advanceTimersByTimeAsync(1000);

    const { loadInitialState } = await import('./task/initialState.ts');
    const { initialState } = loadInitialState();
    expect(initialState.categories).toHaveLength(1);
    expect(initialState.tasks.map((task) => task.categoryIds)).toEqual([[initialState.categories[0].id], [initialState.categories[0].id]]);
  });

  it('does not ask the cloud sync to upload a copy of the other window\'s save, but does for a join', async () => {
    const { useTaskStore, STORAGE_KEY, data } = await freshStore();
    const { isAdopting } = await import('../utils/windowSync.ts');
    const seen: boolean[] = [];
    useTaskStore.subscribe((state, previous) => { if (state.tasks !== previous.tasks) seen.push(isAdopting()); });

    data.set(STORAGE_KEY, otherWindowSave({ tasks: [savedTask('t1', 'From the other window')] }));
    useTaskStore.getState().adoptStoredData();
    expect(seen).toEqual([true]);
    expect(isAdopting()).toBe(false); // and the mark is gone again

    useTaskStore.getState().addTask('Typed here'); // not an adoption
    data.set(STORAGE_KEY, otherWindowSave({ tasks: [savedTask('t2', 'Another from there')] }));
    useTaskStore.getState().adoptStoredData(); // a join
    expect(seen).toEqual([true, false, false]);
  });

  it('keeps this window\'s own place and appearance', async () => {
    const { useTaskStore, STORAGE_KEY, data } = await freshStore();
    useTaskStore.getState().setSearchQuery('milk');
    useTaskStore.getState().setRowDensity('compact');
    data.set(STORAGE_KEY, otherWindowSave({ rowDensity: 'comfortable', sidebarCollapsed: true }));

    useTaskStore.getState().adoptStoredData();

    expect(useTaskStore.getState().searchQuery).toBe('milk');
    expect(useTaskStore.getState().rowDensity).toBe('compact');
    expect(useTaskStore.getState().sidebarCollapsed).toBe(false);
  });
});
