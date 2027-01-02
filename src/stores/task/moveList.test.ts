import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The store reads localStorage when it loads, so every test builds a fresh store on top of a fake one.
async function freshStore() {
  vi.resetModules();
  const data = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => (data.has(key) ? data.get(key)! : null),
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

type Store = Awaited<ReturnType<typeof freshStore>>;

describe('moving lists', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

  const names = (store: Store, groupId: string | null) =>
    store.getState().getGroupedLists().find((section) => (section.group?.id ?? null) === groupId)?.lists.map((list) => list.name) ?? [];
  const find = (store: Store, name: string) => store.getState().lists.find((list) => list.name === name)!;
  /** The names of the lists that are not the same object as before */
  const touched = (store: Store, before: ReturnType<Store['getState']>['lists']) => store.getState().lists.filter((list) => !before.includes(list)).map((list) => list.name);

  /** Three lists outside any group, and two in "Projects" */
  async function setup() {
    const store = await freshStore();
    store.getState().addGroup('Projects');
    const group = store.getState().listGroups[0].id;
    for (const name of ['A', 'B', 'C']) store.getState().addList(name);
    for (const name of ['P', 'Q']) store.getState().addList(name, undefined, undefined, group);
    return { store, group, id: (name: string) => find(store, name).id, move: store.getState().moveListToPosition };
  }

  it('puts a list before or after another one, and changes only that one', async () => {
    const { store, id, move } = await setup();
    let before = store.getState().lists;
    move(id('C'), null, id('A'));
    expect(names(store, null)).toEqual(['C', 'A', 'B']);
    expect(touched(store, before)).toEqual(['C']);
    expect(find(store, 'C').movedAt).toBeInstanceOf(Date);
    before = store.getState().lists;
    move(id('C'), null, undefined, id('A'));
    expect(names(store, null)).toEqual(['A', 'C', 'B']);
    expect(touched(store, before)).toEqual(['C']);
  });

  it('moves a list into a group, to a place in it or to its end, and out again', async () => {
    const { store, group, id, move } = await setup();
    const before = store.getState().lists;
    move(id('B'), group, id('Q'));
    expect(names(store, group)).toEqual(['P', 'B', 'Q']);
    store.getState().moveListToGroup(id('A'), group);
    expect(names(store, group)).toEqual(['P', 'B', 'Q', 'A']);
    expect(touched(store, before).sort()).toEqual(['A', 'B']);
    store.getState().moveListToGroup(id('P'), null);
    expect(names(store, null)).toEqual(['C', 'P']);
  });

  it('the lists of a deleted group go after the ones that are there, in their own order', async () => {
    const { store, group } = await setup();
    const before = names(store, null);
    store.getState().deleteGroup(group);
    expect(names(store, null)).toEqual([...before, 'P', 'Q']);
    const orders = store.getState().lists.filter((list) => !list.isSystem).map((list) => list.order);
    expect(new Set(orders).size).toBe(orders.length);
  });

  it('changes nothing when the list, its neighbour or the group is gone, or it is already there', async () => {
    const { store, group, id, move } = await setup();
    const before = store.getState().lists;
    move('gone', null, id('A'));
    move(id('A'), null, 'gone');
    move(id('A'), group, id('B')); // not in that group
    move(id('A'), 'gone');
    move('my-day', null, id('A'));
    move(id('A'), null, id('B'));
    move(id('C'), null);
    expect(store.getState().lists).toBe(before);
  });

  it('makes room between two lists with the same number, and only the moved one counts as moved', async () => {
    const { store, id, move } = await setup();
    store.setState((state) => ({ lists: state.lists.map((list) => (list.name === 'B' ? { ...list, order: 0 } : list)) }));
    const [first, second] = names(store, null);
    move(id('C'), null, id(second));
    expect(names(store, null)).toEqual([first, 'C', second]);
    expect(store.getState().lists.filter((list) => list.movedAt).map((list) => list.name)).toEqual(['C']);
  });

  it('adds a new list last, also after one was deleted', async () => {
    const { store, id } = await setup();
    store.getState().deleteList(id('A'));
    store.getState().addList('D');
    expect(names(store, null)).toEqual(['B', 'C', 'D']);
    expect(new Set(['B', 'C', 'D'].map((name) => find(store, name).order)).size).toBe(3);
  });

  it('puts a copy right after the original without touching the others', async () => {
    const { store, id } = await setup();
    const before = store.getState().lists;
    store.getState().duplicateList(id('A'));
    expect(names(store, null)).toEqual(['A', 'A copy', 'B', 'C']);
    expect(touched(store, before)).toEqual(['A copy']);
  });
});
