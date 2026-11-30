import { STORAGE_KEY } from '../utils/storage.ts';
import { useTaskStore } from './taskStore.ts';
import { useUiStore } from './uiStore.ts';

/** True when this profile's saved data is not in storage (or storage can't be read) */
function savedDataIsGone(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEY) === null;
  } catch {
    return false; // can't tell: change nothing
  }
}

/**
 * Keeps this window in step with the other windows of the app that use the same saved data (a browser tab and the
 * installed app, or two tabs; an add link or a share often opens a second one). The browser tells a window when ANOTHER
 * window saved, never about its own saves. The work is done by the store's `adoptStoredData`; see there for what is
 * guarded against. This only decides which reports count and tidies what the screen had selected.
 *
 * Robustness / pitfalls guarded against:
 * - Only this profile's data counts: other keys (settings, another profile's data, the undo copy) are ignored.
 * - The data being removed ("remove all data" in another window, or the storage cleared): this window stops saving at
 *   once and reloads, so it starts from the empty state like the window that did the removal. Left running it would
 *   write its old copy back at its next change and undo the removal. The report is checked against storage first: if the
 *   data is there again (removed, then saved anew) this is not a removal and nothing is reloaded.
 * - A task, tag or open panel that no longer exists after the change is let go, so nothing on screen points at nothing.
 */
export function startWindowSync(): () => void {
  if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return () => {};

  const onStorage = (event: StorageEvent) => {
    const removal = event.key === null || (event.key === STORAGE_KEY && event.newValue === null);
    if (removal) {
      if (!savedDataIsGone()) return;
      useTaskStore.getState().stopSaving();
      window.location.reload();
      return;
    }
    if (event.key !== STORAGE_KEY) return;
    const result = useTaskStore.getState().adoptStoredData();
    if (result === 'ignored') return;

    const { tasks, categories } = useTaskStore.getState();
    const taskExists = (id: string | null | undefined) => !!id && tasks.some((task) => task.id === id);
    const ui = useUiStore.getState();
    if (ui.selectedTaskId && !taskExists(ui.selectedTaskId)) ui.selectTask(null);
    if (ui.openTask && !taskExists(ui.openTask.id)) ui.clearOpenTask();
    if (ui.tagFilter && !categories.some((category) => category.id === ui.tagFilter)) ui.setTagFilter(null);
  };

  window.addEventListener('storage', onStorage);
  return () => window.removeEventListener('storage', onStorage);
}
