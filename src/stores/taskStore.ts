import { create } from 'zustand';
import { isNewDay, msUntilTomorrow, showToday } from './todayStore.ts';
import { keepCorruptCopy, removedElsewhere, savedElsewhere, saveToStorage } from '../utils/storage.ts';
import { createWriteScheduler, SAVE_DELAY_MS } from '../utils/writeScheduler.ts';
import type { Data } from '../utils/windowSync.ts';
import type { StoreContext, TaskStore } from './task/types.ts';
import { loadInitialState, toPersistedState } from './task/initialState.ts';
import { createTaskActions } from './task/taskActions.ts';
import { createBulkActions } from './task/bulkActions.ts';
import { createTaskQueries } from './task/taskQueries.ts';
import { createListActions } from './task/listActions.ts';
import { createCategoryActions } from './task/categoryActions.ts';
import { createPresetActions } from './task/presetActions.ts';
import { createViewActions } from './task/viewActions.ts';
import { createBackupActions } from './task/backupActions.ts';
import { createWindowSyncActions } from './task/windowSyncActions.ts';

/**
 * The one store for everything the app keeps. The actions are written in the files of ./task, one per area:
 * tasks, task queries, lists and groups, tags, time presets, view and appearance, backups.
 * This file only loads the saved state, decides when saving happens, and joins the groups together.
 */
export const useTaskStore = create<TaskStore>()((set, get) => {
  const { initialState, myDayChangedOnLoad } = loadInitialState();

  // After "remove all data" or an undone import the page reloads from storage; until then nothing may be saved,
  // or the old data in memory would be written straight back.
  let persistenceFrozen = false;

  // Saves are collected: a burst of changes becomes one write (see utils/writeScheduler.ts). The frozen check is
  // repeated when the write runs, so a save requested before a freeze can never run after it.
  // The data parts (not the view or look) as they were when last written or loaded. Updates always make new arrays, so a
  // part that is not the same one any more has changed. Used to tell a waiting save of real data from one that only holds
  // a move to another list (see `hasUnsavedData`).
  const dataParts = (state: Data): Data => ({
    tasks: state.tasks,
    lists: state.lists,
    listGroups: state.listGroups,
    categories: state.categories,
    customTimePresets: state.customTimePresets,
    disabledBuiltInPresets: state.disabledBuiltInPresets,
  });
  let savedParts = dataParts(initialState);
  const markDataSaved = (data: Data = get()) => { savedParts = dataParts(data); };

  let removalSeenAt: number | null = null;
  /**
   * Writes the state to storage.
   *
   * Robustness / pitfalls guarded against:
   * - Another window saved and the browser has not said so yet: that save is taken in first, not written over.
   * - Another window removed all data and the browser has not said so yet: this save waits a moment longer, so the
   *   report can stop it (stores/windowSync.ts). Hiding or closing the window asks for a save at once, more than once;
   *   that does not cut the wait short. If no report comes, the data was cleared in another way and this does save.
   * - Taking in the other save fails: that save is copied aside, and this window's own changes are still saved.
   * - A failed write leaves the data marked as unsaved, and a save that a join asked for stays planned as a second try.
   */
  const writer = createWriteScheduler(() => {
    if (persistenceFrozen) return;
    if (removedElsewhere()) {
      removalSeenAt ??= Date.now();
      if (Date.now() - removalSeenAt < SAVE_DELAY_MS) {
        writer.schedule();
        return;
      }
    }
    removalSeenAt = null;
    if (savedElsewhere()) {
      try {
        get().adoptStoredData();
      } catch (error) {
        console.error('Could not take in what another window saved:', error);
        keepCorruptCopy();
      }
    }
    if (saveToStorage(toPersistedState(get()))) {
      markDataSaved();
      writer.cancel(); // a join above asked for a save; this was it
    }
  });

  // Save to storage soon after state changes
  const saveState = () => {
    if (persistenceFrozen) return;
    writer.schedule();
  };

  // Stop saving for good (until the page reloads) and drop any write still waiting
  const freezePersistence = () => {
    persistenceFrozen = true;
    writer.cancel();
  };

  const context: StoreContext = {
    set,
    get,
    saveState,
    flushWrites: () => writer.flush(),
    freezePersistence,
    toPersistedState,
    // Not tied to a save being queued: a save that failed (storage full) is no longer queued, but its data is still unsaved
    hasUnsavedData: () => (Object.keys(savedParts) as (keyof Data)[]).some((part) => get()[part] !== savedParts[part]),
    savedData: () => savedParts,
    markDataSaved,
    isPersistenceFrozen: () => persistenceFrozen,
  };

  const store = {
    ...initialState,
    ...createTaskActions(context),
    ...createBulkActions(context),
    ...createTaskQueries(context),
    ...createListActions(context),
    ...createCategoryActions(context),
    ...createPresetActions(context),
    ...createViewActions(context),
    ...createBackupActions(context),
    ...createWindowSyncActions(context),
  };

  // Process repeating tasks on store initialization, then again whenever the calendar day changes
  // while the app stays open (the pass is a no-op when nothing is due).
  setTimeout(() => {
    store.processRepeatingTasks();
    if (myDayChangedOnLoad) saveState(); // Persist the My Day reset that was applied while loading
  }, 0);

  if (typeof window !== 'undefined') {
    // A waiting save must not be lost when the tab is closed, hidden, or sent to the background on a phone
    window.addEventListener('pagehide', () => writer.flush());
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') writer.flush();
    });

    /**
     * Brings the tasks and the page to the new day.
     *
     * Robustness / pitfalls guarded against:
     * - Nothing to change in any task: nothing is saved, but `showToday` still makes the page draw the new day.
     * - Called again on the same day (three things call it): it does nothing.
     * - Stopped halfway by an error: `showToday` comes last, so the next check tries again. Both passes only change what
     *   is still out of date, so running them twice does no harm.
     */
    const processDayChange = () => {
      if (!isNewDay()) return;
      store.processRepeatingTasks();
      store.rolloverMyDay();
      showToday();
    };
    // Right at midnight, so a button does not say one thing and do another in the first minute of the day
    const waitForMidnight = () => {
      setTimeout(() => {
        waitForMidnight();
        processDayChange();
      }, msUntilTomorrow());
    };
    waitForMidnight();
    // And once a minute, for a clock or time zone that was changed and for a computer that slept through midnight
    window.setInterval(processDayChange, 60_000);
    // Timers are throttled or frozen while the tab is hidden or the phone is asleep, so also check
    // the moment the app comes back, otherwise yesterday's My Day would show until the next tick.
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') processDayChange();
    });
  }

  return store;
});
