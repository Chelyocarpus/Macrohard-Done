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
    const tag = (id: string) => ({ id, name: id, color: '#ff0000', createdAt: stamp, updatedAt: stamp });
    const group = (id: string, order: number) => ({ id, name: id, order, collapsed: false, createdAt: stamp });
    const before = { categories: [tag('a'), tag('b'), tag('c')], listGroups: [group('x', 0), group('y', 1)] };
    const after = { categories: [tag('c'), tag('a'), tag('b')], listGroups: [group('x', 1), group('y', 0)] };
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

    it('gives way to an order changed here that is still waiting to be saved', async () => {
      const { useTaskStore, STORAGE_KEY, data, orders } = await opened();
      useTaskStore.getState().moveCategory('b', 'a');
      data.set(STORAGE_KEY, otherWindowSave({ ...after, categories: [...after.categories, tag('new')] }));

      expect(useTaskStore.getState().adoptStoredData()).toBe('merged');
      expect(orders()).toEqual({ tags: 'bacnew', groups: 'yx' }); // the groups were not touched here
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

  it('takes the other window\'s version of a task when it is the newer one', async () => {
    const { useTaskStore, STORAGE_KEY, data } = await freshStore();
    data.set(STORAGE_KEY, otherWindowSave({ tasks: [savedTask('t1', 'Old', '2026-11-30T09:00:00.000Z')] }));
    useTaskStore.getState().adoptStoredData();
    useTaskStore.getState().updateTask('t1', { notes: 'Edited here, a moment ago' });
    data.set(STORAGE_KEY, otherWindowSave({ tasks: [savedTask('t1', 'Edited there, later', '2099-01-01T00:00:00.000Z')] }));

    expect(useTaskStore.getState().adoptStoredData()).toBe('merged');
    expect(useTaskStore.getState().tasks.find((task) => task.id === 't1')?.title).toBe('Edited there, later');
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
