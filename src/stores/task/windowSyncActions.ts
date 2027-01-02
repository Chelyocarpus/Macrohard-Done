import { loadFromStorage, savedElsewhere, storageIsCurrent } from '../../utils/storage.ts';
import { mergeAppData, runAsAdopted } from '../../utils/windowSync.ts';
import { normalizeCategoryName } from '../../utils/tagName.ts';
import { loadInitialState } from './initialState.ts';
import type { StoreContext, TaskStore } from './types.ts';

/** Following the other windows of the app (a browser tab and the installed app, or two tabs) */
export const createWindowSyncActions = ({ set, get, saveState, flushWrites, hasUnsavedData, savedData, markDataSaved, isPersistenceFrozen, freezePersistence }: StoreContext): Pick<TaskStore, 'adoptStoredData' | 'settle' | 'stopSaving'> => ({
  /**
   * The saved data was removed by another window ("remove all data"): stop saving for good, as the window that did the
   * removal does, so nothing from here can write the old data back before the page reloads.
   *
   * Robustness / pitfalls guarded against: a save still waiting is dropped, not written (`freezePersistence` cancels it
   * and every later request is ignored), so the removal cannot be undone by a stale window.
   */
  stopSaving: () => freezePersistence(),

  /**
   * Syncing calls this before it compares or sends anything, so that the account never gets a change that is not saved on this
   * device, and never counts as deleted what another window just added.
   *
   * Robustness / pitfalls guarded against:
   * - Another window saved and the browser has not said so yet: taken in first. If that can't be read, this window's data is saved over
   *   it (a copy is kept, see `loadFromStorage`).
   * - Nothing saved yet, or only the settings of a new profile: the data is written once, so there is something the sync belongs to.
   * - Storage full, emptied by another window, or saving stopped: false, and nothing is synced.
   */
  settle: () => {
    if (isPersistenceFrozen()) return false;
    const taken = !savedElsewhere() || get().adoptStoredData() !== 'ignored';
    if (!taken || hasUnsavedData() || !storageIsCurrent()) saveState();
    flushWrites();
    return !hasUnsavedData() && storageIsCurrent();
  },

  /**
   * Another window saved: this window takes over what it saved, so the next save from here cannot overwrite it with
   * an older copy. Called when the browser reports that the saved data changed (stores/windowSync.ts); that report
   * never comes from this window's own saves, so it can't loop.
   *
   * Robustness / pitfalls guarded against:
   * - A stale window overwriting a newer save (the whole app state is written as one text, last write wins): this window
   *   follows every save made elsewhere, so what it writes next already includes it.
   * - A change to the data (tasks, lists, groups, tags, time presets) waiting to be saved here at that moment (saves are
   *   delayed a moment): the two copies are joined instead of one replacing the other (utils/windowSync.ts), and a save
   *   of the join is requested, so neither window's change is lost. Both are compared with the data they started from. After
   *   a join that is what the other window saved, or its next save would be compared with data that is too old and
   *   something it deleted in between would come back. A waiting save that only holds a move to another
   *   list, the sidebar or the theme is not a data change: the other window's data is simply taken, so it can't bring
   *   back what that window deleted or keep a list it renamed.
   * - The cloud sync is not asked to upload a copy of another window's save (that window does it).
   * - Storage that holds nothing, or text that can't be read (a half-written save, damaged data): nothing changes here.
   *   Never fall back to the empty starting state, which would show an empty app and then save it over real data.
   * - After "remove all data" or an undone import (saving is frozen, the page reloads): nothing is changed or saved.
   * - Where this window is looking and how it looks (the open list, search, theme, row height, sidebar) stay as they are:
   *   only the data is taken over. If the open list or tag no longer exists in the new data, the view moves to My Day,
   *   so it never points at nothing. An open tag that became one with another of the same name stays open as that one.
   * - Only memory changes here, and no write is made unless a save was already waiting: following another window can
   *   never write over what that window saved.
   */
  adoptStoredData: () => {
    if (isPersistenceFrozen()) return 'ignored';
    const saved = loadFromStorage();
    if (!saved) return 'ignored';

    const incoming = loadInitialState(saved).initialState;
    const current = get();
    const merging = hasUnsavedData();
    const data = merging ? mergeAppData(savedData(), current, incoming) : {
      tasks: incoming.tasks,
      lists: incoming.lists,
      listGroups: incoming.listGroups,
      categories: incoming.categories,
      customTimePresets: incoming.customTimePresets,
      disabledBuiltInPresets: incoming.disabledBuiltInPresets,
    };

    // The open tag, or the one with its name that took its place
    const openTag = current.categories.find((category) => category.id === current.currentCategoryId);
    const openName = openTag && normalizeCategoryName(openTag.name);
    const shownTag = data.categories.find((category) => category.id === current.currentCategoryId)
      ?? data.categories.find((category) => normalizeCategoryName(category.name) === openName);
    const viewGone =
      (current.currentView === 'list' && !data.lists.some((list) => list.id === current.currentListId))
      || (current.currentView === 'category' && !shownTag);
    const next = viewGone ? { ...data, currentView: 'my-day' as const, currentListId: undefined, currentCategoryId: undefined }
      : current.currentView === 'category' ? { ...data, currentCategoryId: shownTag?.id } : data;
    // A copy of what another window saved is not uploaded to the cloud from here (that window does it); a join that holds
    // this window's own waiting change is (its upload was already scheduled when that change was made)
    if (merging) set(next);
    else runAsAdopted(() => set(next));

    // What storage holds now. After a join the store holds more than that, so it still counts as unsaved.
    markDataSaved(merging ? incoming : undefined);
    if (merging) saveState();
    return merging ? 'merged' : 'adopted';
  },
});
