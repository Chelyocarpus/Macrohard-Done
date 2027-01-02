import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../utils/taskDom.ts', () => ({ focusTaskRowSoon: vi.fn(), findTaskRow: vi.fn(), getTaskSections: vi.fn(), getVisibleTaskIds: vi.fn() }));

// The stores read localStorage when they load, so every test builds fresh ones on top of a fake one
async function openList() {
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
  const { useTaskStore } = await import('../stores/taskStore.ts');
  const { useUiStore } = await import('../stores/uiStore.ts');
  const { useCompletionHoldStore } = await import('../stores/completionHoldStore.ts');
  const { moveSelectedTask } = await import('./useKeyboardShortcuts.ts');
  useTaskStore.getState().addList('Shop');
  const currentListId = useTaskStore.getState().lists.find((list) => list.name === 'Shop')!.id;
  useTaskStore.setState({ currentView: 'list', currentListId });
  for (const title of ['a', 'b', 'c']) useTaskStore.getState().addTask(title, currentListId);
  const tasks = () => useTaskStore.getState().getTasksForCurrentView();
  const idOf = (title: string) => tasks().find((task) => task.title === title)!.id;
  const set = (title: string, change: object) =>
    useTaskStore.setState((state) => ({ tasks: state.tasks.map((task) => (task.title === title ? { ...task, ...change } : task)) }));
  return { shown: () => tasks().map((task) => task.title).join(''), move: (title: string, delta: -1 | 1) => moveSelectedTask(idOf(title), delta), idOf, set, useUiStore, useCompletionHoldStore };
}

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('moving the selected task with Alt and the arrow keys', () => {
  it('goes one step, and nowhere at the ends', async () => {
    const { move, shown } = await openList();
    move('a', 1);
    expect(shown()).toBe('bac');
    move('b', -1);
    move('c', 1);
    expect(shown()).toBe('bac');
  });

  it('goes past the next task the tag filter shows', async () => {
    const { move, shown, set, useUiStore } = await openList();
    for (const title of ['a', 'c']) set(title, { categoryIds: ['home'] });
    useUiStore.setState({ tagFilter: 'home' });
    move('a', 1);
    expect(shown()).toBe('bca');
  });

  it('counts a task that was just completed for as long as it is among the open ones', async () => {
    const { move, shown, set, idOf, useCompletionHoldStore } = await openList();
    set('b', { completed: true });
    useCompletionHoldStore.getState().start(idOf('b'));
    move('a', 1);
    expect(shown()).toBe('bac');
    await vi.advanceTimersByTimeAsync(5000);
    move('c', -1);
    expect(shown().replace('b', '')).toBe('ca');
  });
});
