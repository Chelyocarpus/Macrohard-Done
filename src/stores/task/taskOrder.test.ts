import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The store reads localStorage when it loads, so every test builds a fresh store on top of a fake one.
async function openStore(data: Map<string, string>) {
  vi.resetModules();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => { data.set(key, value); },
    removeItem: (key: string) => { data.delete(key); },
    clear: () => data.clear(),
    key: () => null,
    length: 0,
  });
  const { useTaskStore } = await import('../taskStore.ts');
  await vi.advanceTimersByTimeAsync(1000);
  return useTaskStore;
}

/** A store with a list of four tasks and one task elsewhere, and short ways to move them and look at them */
async function freshStore() {
  const data = new Map<string, string>();
  const useTaskStore = await openStore(data);
  const { addTask } = useTaskStore.getState();
  useTaskStore.getState().addList('Shop');
  const listId = useTaskStore.getState().lists.find((list) => list.name === 'Shop')!.id;
  for (const title of ['a', 'b', 'c', 'd']) addTask(title, listId);
  addTask('elsewhere');
  await vi.advanceTimersByTimeAsync(1000);

  const tasks = () => useTaskStore.getState().tasks;
  const idOf = (title: string) => tasks().find((task) => task.title === title)!.id;
  /** What the list shows, as titles */
  const shown = () => useTaskStore.getState().getFilteredTasks({ listId }).map((task) => task.title).join('');
  const set = (title: string, change: object) =>
    useTaskStore.setState({ tasks: tasks().map((task) => (task.title === title ? { ...task, ...change } : task)) });
  /** Moves `title` so that the screen shows `next`; says which tasks were written */
  const move = (title: string, next: string, more: string[] = []) => {
    const before = new Map(tasks().map((task) => [task.id, task]));
    useTaskStore.getState().moveTask(idOf(title), [...[...next].map(idOf), ...more]);
    return tasks().filter((task) => before.get(task.id) !== task).map((task) => task.title).join('');
  };
  return { useTaskStore, data, listId, tasks, idOf, shown, set, move };
}

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('moveTask', () => {
  it('writes only the moved task, up, down and to both ends', async () => {
    const { move, shown } = await freshStore();
    for (const [title, next] of [['d', 'adbc'], ['a', 'dbac'], ['c', 'cdba'], ['c', 'dbac']] as const) {
      expect(move(title, next)).toBe(title);
      expect(shown()).toBe(next);
    }
  });

  it('gives the moved task a new change time and leaves the others theirs', async () => {
    const { move, tasks } = await freshStore();
    const before = new Map(tasks().map((task) => [task.title, task.updatedAt.getTime()]));
    await vi.advanceTimersByTimeAsync(5000);
    move('d', 'adbc');
    expect(tasks().filter((task) => task.updatedAt.getTime() !== before.get(task.title)).map((task) => task.title)).toEqual(['d']);
  });

  it('writes nothing when the task is already there, is gone, or the ids are of other tasks', async () => {
    const { move, useTaskStore, idOf, tasks } = await freshStore();
    const before = tasks();
    expect(move('b', 'abcd')).toBe('');
    useTaskStore.getState().moveTask('gone', ['gone', idOf('a')]);
    useTaskStore.getState().moveTask(idOf('b'), ['gone', idOf('b'), idOf('elsewhere')]);
    useTaskStore.getState().moveTask(idOf('b'), [idOf('a'), idOf('c')]);
    useTaskStore.getState().moveTask(idOf('b'), []);
    expect(tasks()).toBe(before);
  });

  it('leaves a task alone that another window put in another list during the drag', async () => {
    const { useTaskStore, move, set, tasks } = await freshStore();
    useTaskStore.getState().addTask('elsewhere too');
    set('d', { listId: 'all', order: 0.5 }); // between the two elsewhere
    const before = tasks();
    expect(move('d', 'adbc')).toBe('');
    expect(tasks()).toBe(before);
  });

  it('leaves tasks a search hides where they are', async () => {
    const { move, shown } = await freshStore();
    expect(move('d', 'da')).toBe('d'); // b and c are hidden
    expect(shown()).toBe('dabc');
    expect(move('d', 'bd')).toBe('d'); // a and c are hidden
    expect(shown()).toBe('abdc');
  });

  it('moves among the tasks pinned like it, and not across that line', async () => {
    const { move, set, shown } = await freshStore();
    set('c', { pinned: true });
    expect(shown()).toBe('cabd');
    expect(move('d', 'dcab')).toBe('d'); // dropped above the pinned one: first of the others
    expect(shown()).toBe('cdab');
    expect(move('c', 'dacb')).toBe(''); // the only pinned one stays on top
    set('b', { pinnedGlobally: true });
    expect(shown()).toBe('bcda');
    expect(move('c', 'cbda')).toBe(''); // one pinned everywhere stays above one pinned in the list
  });

  it('needs one change next to finished tasks with the same number (a repeating task and its next occurrence)', async () => {
    const { move, set, tasks, shown } = await freshStore();
    const same = tasks().find((task) => task.title === 'b')!.order;
    set('b', { completed: true });
    set('c', { order: same });
    expect(move('d', 'adc')).toBe('d');
    expect(shown().replace('b', '')).toBe('adc');
  });

  it('makes room when two tasks on screen have the same number', async () => {
    const { move, set, tasks, listId, shown } = await freshStore();
    const same = tasks().find((task) => task.title === 'b')!.order;
    set('c', { order: same });
    const times = new Map(tasks().map((task) => [task.title, task.updatedAt.getTime()]));
    await vi.advanceTimersByTimeAsync(5000);
    const next = `${shown().slice(0, 2)}d${shown()[2]}`; // b and c in the order the screen has them
    move('d', next);
    expect(shown()).toBe(next);
    expect(tasks().filter((task) => task.updatedAt.getTime() !== times.get(task.title)).map((task) => task.title)).toEqual(['d']);
    const orders = tasks().filter((task) => task.listId === listId).map((task) => task.order);
    expect(new Set(orders).size).toBe(4);
  });

  it('stays right after hundreds of moves into the same place', async () => {
    const { move, shown } = await freshStore();
    let [first, second, third] = ['b', 'c', 'd'];
    for (let n = 0; n < 300; n++) {
      [first, second, third] = [third, first, second];
      move(first, `a${first}${second}${third}`);
      expect(shown()).toBe(`a${first}${second}${third}`);
    }
  });

  it('keeps the place after saving and opening again', async () => {
    const { move, data, listId } = await freshStore();
    move('d', 'adbc');
    await vi.advanceTimersByTimeAsync(1000);
    const reopened = await openStore(data);
    expect(reopened.getState().getFilteredTasks({ listId }).map((task) => task.title).join('')).toBe('adbc');
  });
});
