import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The store module reads localStorage and registers window listeners when it loads, so each test builds fresh modules
// on a fake storage and a fake window that remembers the listeners.
async function setup() {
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
  const listeners = new Map<string, (event: unknown) => void>();
  const reload = vi.fn();
  vi.stubGlobal('window', {
    addEventListener: (name: string, handler: (event: unknown) => void) => { listeners.set(name, handler); },
    removeEventListener: (name: string) => { listeners.delete(name); },
    setInterval: () => 0,
    location: { reload },
  });
  vi.stubGlobal('document', { addEventListener: () => {}, visibilityState: 'visible' });
  const { useTaskStore } = await import('./taskStore.ts');
  const { useUiStore } = await import('./uiStore.ts');
  const { STORAGE_KEY } = await import('../utils/storage.ts');
  const { startWindowSync } = await import('./windowSync.ts');
  const stop = startWindowSync();
  return { useTaskStore, useUiStore, STORAGE_KEY, data, listeners, stop, reload };
}

const stamp = '2026-11-30T09:00:00.000Z';
const save = (tasks: unknown[]) => JSON.stringify({ tasks, lists: [], listGroups: [], categories: [], customTimePresets: [], disabledBuiltInPresets: [] });
const task = (id: string, title: string) => ({ id, title, completed: false, listId: 'all', createdAt: stamp, updatedAt: stamp, order: 0 });

describe('window sync listener', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

  it('follows a save made by another window', async () => {
    const { useTaskStore, STORAGE_KEY, data, listeners } = await setup();
    const next = save([task('t1', 'From elsewhere')]);
    data.set(STORAGE_KEY, next);

    listeners.get('storage')!({ key: STORAGE_KEY, newValue: next });

    expect(useTaskStore.getState().tasks.map((entry) => entry.title)).toEqual(['From elsewhere']);
  });

  it('ignores other keys', async () => {
    const { useTaskStore, STORAGE_KEY, data, listeners, reload } = await setup();
    useTaskStore.getState().addTask('Stay');
    data.set(STORAGE_KEY, save([task('t1', 'Not followed')]));

    listeners.get('storage')!({ key: 'some-other-key', newValue: 'x' });

    expect(useTaskStore.getState().tasks.map((entry) => entry.title)).toEqual(['Stay']);
    expect(reload).not.toHaveBeenCalled();
  });

  it('stops saving and reloads when another window removed all data, so the removal is not undone', async () => {
    const { useTaskStore, STORAGE_KEY, data, listeners, reload } = await setup();
    useTaskStore.getState().addTask('Waiting to be saved here');
    data.delete(STORAGE_KEY); // the other window removed everything

    listeners.get('storage')!({ key: STORAGE_KEY, newValue: null });
    await vi.advanceTimersByTimeAsync(5000);
    useTaskStore.getState().addTask('Added after the removal');
    await vi.advanceTimersByTimeAsync(5000);

    expect(reload).toHaveBeenCalledTimes(1);
    expect(data.has(STORAGE_KEY)).toBe(false); // nothing was written back
  });

  it('does the same when the whole storage was cleared', async () => {
    const { STORAGE_KEY, data, listeners, reload } = await setup();
    data.delete(STORAGE_KEY);
    listeners.get('storage')!({ key: null, newValue: null });
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('does not reload for a removal report when the data has been saved again since', async () => {
    const { useTaskStore, STORAGE_KEY, data, listeners, reload } = await setup();
    data.set(STORAGE_KEY, save([task('t1', 'Back again')]));

    listeners.get('storage')!({ key: STORAGE_KEY, newValue: null });
    useTaskStore.getState().addTask('Still saving');
    useTaskStore.getState().flushPendingSave();

    expect(reload).not.toHaveBeenCalled();
    expect(JSON.parse(data.get(STORAGE_KEY)!).tasks.length).toBeGreaterThan(0);
  });

  it('lets go of a selected task that the other window deleted', async () => {
    const { useUiStore, STORAGE_KEY, data, listeners } = await setup();
    const first = save([task('t1', 'Here')]);
    data.set(STORAGE_KEY, first);
    listeners.get('storage')!({ key: STORAGE_KEY, newValue: first });
    useUiStore.getState().openTaskDetails('t1');

    const second = save([]);
    data.set(STORAGE_KEY, second);
    listeners.get('storage')!({ key: STORAGE_KEY, newValue: second });

    expect(useUiStore.getState().selectedTaskId).toBeNull();
    expect(useUiStore.getState().openTask).toBeNull();
  });

  it('stops listening when asked', async () => {
    const { listeners, stop } = await setup();
    expect(listeners.has('storage')).toBe(true);
    stop();
    expect(listeners.has('storage')).toBe(false);
  });
});
