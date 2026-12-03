import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WELCOME_DISMISSED_KEY } from '../utils/welcome.ts';

// The task store reads localStorage when it loads, so every test builds fresh stores on top of a fake one.
async function fresh(options: { saved?: string } = {}) {
  vi.resetModules();
  vi.unstubAllGlobals(); // a second call in one test must not load the task store on top of the first call's fake window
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
  // The browser's `storage` event reaches the window object: a bare EventTarget stands in for it. It is put in place after
  // the stores are loaded (the task store sets up its page listeners when it loads and has no use for this fake), and
  // before `startWelcomeWatch`, which looks for a window only when it is called.
  const win = new EventTarget();
  const listened: string[] = [];
  const realAdd = win.addEventListener.bind(win);
  win.addEventListener = ((type: string, ...rest: [EventListenerOrEventListenerObject | null, ...unknown[]]) => {
    listened.push(type);
    return realAdd(type, ...(rest as [EventListenerOrEventListenerObject | null]));
  }) as typeof win.addEventListener;
  vi.stubGlobal('window', win);
  const addTask = (title: string) => useTaskStore.getState().addTask(title, useTaskStore.getState().lists[0].id);
  /** What another window's write looks like in this one */
  const otherWindowSaved = (key: string | null, newValue: string | null) => win.dispatchEvent(Object.assign(new Event('storage'), { key, newValue }));
  return { data, tasks: useTaskStore, addTask, listened, otherWindowSaved, ...welcome };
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

  it('hides the card here when another window dismisses it, without writing the flag a second time', async () => {
    const t = await fresh();
    t.startWelcomeWatch();
    expect(t.useWelcomeStore.getState().dismissed).toBe(false);
    t.otherWindowSaved(WELCOME_DISMISSED_KEY, '1');
    expect(t.useWelcomeStore.getState().dismissed).toBe(true);
    expect(t.data.has(WELCOME_DISMISSED_KEY)).toBe(false); // the other window wrote it; this one only follows
  });

  it('ignores storage events about other things', async () => {
    const t = await fresh();
    t.startWelcomeWatch();
    t.otherWindowSaved('todo-clone-data', '1');
    t.otherWindowSaved(WELCOME_DISMISSED_KEY, null);
    t.otherWindowSaved(null, null); // "remove all site data" in another window
    expect(t.useWelcomeStore.getState().dismissed).toBe(false);
  });

  it('listens for other windows once, however often it is called', async () => {
    const t = await fresh();
    t.startWelcomeWatch();
    t.startWelcomeWatch();
    expect(t.listened.filter((type) => type === 'storage')).toHaveLength(1);
  });

  it('still hides the card for this visit when the choice cannot be saved', async () => {
    const t = await fresh();
    t.startWelcomeWatch();
    vi.stubGlobal('localStorage', { ...localStorage, setItem: () => { throw new Error('quota exceeded'); } });
    expect(() => t.addTask('Milk')).not.toThrow();
    expect(t.useWelcomeStore.getState().dismissed).toBe(true);
  });
});
