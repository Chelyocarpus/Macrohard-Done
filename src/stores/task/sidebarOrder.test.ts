import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The store reads localStorage when it loads, so every test builds a fresh store on top of a fake one.
async function freshStore() {
  vi.resetModules();
  const data = new Map<string, string>();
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
type Store = Awaited<ReturnType<typeof freshStore>>;

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('moveGroup', () => {
  const names = (store: Store) => store.getState().getGroupedLists().flatMap(({ group }) => (group ? [group.name] : []));
  const id = (store: Store, name: string) => store.getState().listGroups.find((group) => group.name === name)!.id;

  it('puts a group in the place of another and keeps its lists in it', async () => {
    const store = await freshStore();
    for (const name of ['One', 'Two', 'Three']) store.getState().addGroup(name);
    store.getState().addList('Inside', undefined, undefined, id(store, 'Three'));
    store.getState().moveGroup(id(store, 'Three'), id(store, 'One'));
    expect(names(store)).toEqual(['Three', 'One', 'Two']);
    expect(store.getState().getListsInGroup(id(store, 'Three')).map((list) => list.name)).toEqual(['Inside']);
  });

  it('works when a removed group left two groups with the same number', async () => {
    const store = await freshStore();
    for (const name of ['One', 'Two', 'Three']) store.getState().addGroup(name);
    store.getState().deleteGroup(id(store, 'One'));
    store.getState().addGroup('Four'); // gets the number "Three" has
    store.getState().moveGroup(id(store, 'Four'), id(store, 'Three'));
    expect(names(store)).toEqual(['Two', 'Four', 'Three']);
    expect(new Set(store.getState().listGroups.map((group) => group.order)).size).toBe(3);
  });

  it('changes nothing for a group that is gone or dropped on itself', async () => {
    const store = await freshStore();
    for (const name of ['One', 'Two']) store.getState().addGroup(name);
    const before = store.getState().listGroups;
    store.getState().moveGroup('gone', id(store, 'One'));
    store.getState().moveGroup(id(store, 'One'), id(store, 'One'));
    expect(store.getState().listGroups).toBe(before);
  });
});

describe('moveCategory', () => {
  const names = (store: Store) => store.getState().categories.map((tag) => tag.name);
  const id = (store: Store, name: string) => store.getState().categories.find((tag) => tag.name === name)!.id;

  it('puts a tag in the place of another, up and down, and loses none', async () => {
    const store = await freshStore();
    for (const name of ['aaa', 'bbb', 'ccc', 'ddd']) store.getState().addCategory(name);
    const start = names(store);
    store.getState().moveCategory(id(store, 'ddd'), id(store, start[0]));
    expect(names(store)).toEqual(['ddd', ...start.filter((name) => name !== 'ddd')]);
    store.getState().moveCategory(id(store, 'ddd'), id(store, start[start.length - 2]));
    expect(names(store)).toEqual(start);
  });

  it('changes only the moved tag, and a new tag still goes last', async () => {
    const store = await freshStore();
    for (const name of ['aaa', 'bbb', 'ccc', 'ddd']) store.getState().addCategory(name);
    const before = store.getState().categories;
    store.getState().moveCategory(id(store, 'ddd'), id(store, 'bbb'));
    expect(store.getState().categories.filter((tag) => !before.includes(tag)).map((tag) => tag.name)).toEqual(['ddd']);
    store.getState().moveCategory(id(store, 'aaa'), id(store, 'ccc'));
    store.getState().addCategory('eee');
    expect(names(store).slice(-5)).toEqual(['ddd', 'bbb', 'ccc', 'aaa', 'eee']);
    const orders = store.getState().categories.map((tag) => tag.order);
    expect(orders).toEqual([...orders].sort((one, two) => one - two));
    expect(new Set(orders).size).toBe(orders.length);
  });

  it('makes room between two tags with the same number', async () => {
    const store = await freshStore();
    for (const name of ['aaa', 'bbb', 'ccc']) store.getState().addCategory(name);
    store.setState({ categories: store.getState().categories.slice(-3).map((tag, index) => ({ ...tag, order: index === 2 ? 1 : 0 })) });
    const [first, second] = names(store);
    store.getState().moveCategory(id(store, 'ccc'), id(store, second));
    expect(names(store)).toEqual([first, 'ccc', second]);
    expect(store.getState().categories.map((tag) => tag.order)).toEqual([0, 1, 2]);
    expect(store.getState().categories.filter((tag) => tag.movedAt).map((tag) => tag.name)).toEqual(['ccc']);
  });

  it('changes nothing for a tag that is gone or dropped on itself', async () => {
    const store = await freshStore();
    for (const name of ['aaa', 'bbb']) store.getState().addCategory(name);
    const before = store.getState().categories;
    store.getState().moveCategory('gone', id(store, 'aaa'));
    store.getState().moveCategory(id(store, 'aaa'), 'gone');
    store.getState().moveCategory(id(store, 'aaa'), id(store, 'aaa'));
    expect(store.getState().categories).toBe(before);
  });
});
