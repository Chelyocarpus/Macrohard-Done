import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WELCOME_DISMISSED_KEY } from '../utils/welcome.ts';

// The task store reads localStorage when it loads, so every test builds fresh stores on top of a fake one.
async function fresh(options: { saved?: string } = {}) {
  vi.resetModules();
  const data = new Map<string, string>();
  if (options.saved) data.set('todo-clone-data', options.saved);
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => (data.has(key) ? data.get(key)! : null),
    setItem: (key: string, value: string) => { data.set(key, value); },
    removeItem: (key: string) => { data.delete(key); },
    clear: () => data.clear(),
    key: () => null,
    length: 0,
  });
  const { useTaskStore } = await import('./taskStore.ts');
  const welcome = await import('./welcomeStore.ts');
  await vi.advanceTimersByTimeAsync(1000);
  const addTask = (title: string) => useTaskStore.getState().addTask(title, useTaskStore.getState().lists[0].id);
  return { data, tasks: useTaskStore, addTask, ...welcome };
}

describe('startWelcomeWatch', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

  it('keeps the card for a brand-new profile', async () => {
    const t = await fresh();
    t.startWelcomeWatch();
    expect(t.useWelcomeStore.getState().dismissed).toBe(false);
    expect(t.data.has(WELCOME_DISMISSED_KEY)).toBe(false);
  });

  it('dismisses it for good when the first task is added on a page other than My Day', async () => {
    const t = await fresh();
    t.startWelcomeWatch();
    t.tasks.setState({ currentView: 'all' });
    expect(t.addTask('Milk')).toBe(true);
    expect(t.useWelcomeStore.getState().dismissed).toBe(true);
    expect(t.data.get(WELCOME_DISMISSED_KEY)).toBe('1');
  });

  it('does not bring the card back when every task is deleted afterwards', async () => {
    const t = await fresh();
    t.startWelcomeWatch();
    t.addTask('Milk');
    t.tasks.setState({ tasks: [] });
    expect(t.useWelcomeStore.getState().dismissed).toBe(true);
    expect(t.data.get(WELCOME_DISMISSED_KEY)).toBe('1');
  });

  it('dismisses it at start for someone who already has tasks, without waiting for a change', async () => {
    const first = await fresh();
    first.addTask('Milk');
    await vi.advanceTimersByTimeAsync(1000);
    const saved = first.data.get('todo-clone-data');
    expect(saved).toBeTruthy(); // the first session saved its task

    const second = await fresh({ saved });
    expect(second.tasks.getState().tasks).toHaveLength(1);
    second.startWelcomeWatch();
    expect(second.useWelcomeStore.getState().dismissed).toBe(true);
    expect(second.data.get(WELCOME_DISMISSED_KEY)).toBe('1');
  });

  it('subscribes once, however often it is called', async () => {
    const t = await fresh();
    const subscribe = vi.spyOn(t.tasks, 'subscribe');
    t.startWelcomeWatch();
    t.startWelcomeWatch();
    expect(subscribe).toHaveBeenCalledTimes(1);
  });

  it('still hides the card for this visit when the choice cannot be saved', async () => {
    const t = await fresh();
    t.startWelcomeWatch();
    vi.stubGlobal('localStorage', { ...localStorage, setItem: () => { throw new Error('quota exceeded'); } });
    expect(() => t.addTask('Milk')).not.toThrow();
    expect(t.useWelcomeStore.getState().dismissed).toBe(true);
  });
});
