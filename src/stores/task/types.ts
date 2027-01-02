import type { StoreApi } from 'zustand';
import type { Task, TaskList, ListGroup, AppState, ViewType, TaskFilter, Category, ThemePreference, RowDensity } from '../../types/index.ts';
import type { BackupData, CommitResult } from '../../utils/backup.ts';
import type { Data } from '../../utils/windowSync.ts';

export interface NewTaskOptions {
  important?: boolean;
  dueDate?: Date;
  /** Time of day the task is due, in minutes after midnight (needs a due date) */
  dueTime?: number;
  reminder?: Date;
  /** Remind this many minutes before the due time (replaces `reminder`) */
  remindBefore?: number;
  notes?: string;
  myDay?: boolean;
  repeat?: string;
  repeatDays?: number[];
  repeatInterval?: number;
  repeatAnchor?: Task['repeatAnchor'];
  steps?: { title: string }[];
  categoryIds?: string[];
}

/** One change applied to every task of a bulk action. Only the fields that are set are changed. */
export interface BulkChange {
  important?: boolean;
  myDay?: boolean;
  /** Pinned to the top of its list */
  pinned?: boolean;
  /** A day to set, or null to clear the due date */
  dueDate?: Date | null;
  /** Move to this list ("all" is the default Tasks list) */
  listId?: string;
  addTagIds?: string[];
  removeTagIds?: string[];
}

/**
 * - `adopted`: this window had nothing waiting to be saved, so it now shows the other window's data
 * - `merged`: this window had a change waiting, so both copies were joined and the join will be saved
 * - `ignored`: nothing was done (saving is frozen, or storage holds nothing readable)
 */
export type AdoptResult = 'adopted' | 'merged' | 'ignored';

export interface TaskStore extends AppState {
  // Actions
  /** Applies one change to many tasks, with one Undo. Returns how many tasks really changed. */
  updateManyTasks: (ids: readonly string[], change: BulkChange) => number;
  /** Completes (true) or reopens (false) many tasks, with one Undo. Returns how many changed. */
  completeManyTasks: (ids: readonly string[], completed: boolean) => number;
  /** Deletes many tasks, with one Undo. Returns how many were deleted. */
  deleteManyTasks: (ids: readonly string[]) => number;
  /** Returns true when the task was created, false when validation or creation failed (an error toast is shown). */
  addTask: (title: string, listId?: string, options?: NewTaskOptions) => boolean;
  updateTask: (id: string, updates: Partial<Task>) => void;
  /** Removes tasks added to My Day on an earlier day from My Day. Runs on load and whenever the day changes. */
  rolloverMyDay: () => void;
  deleteTask: (id: string) => void;
  toggleTask: (id: string) => void;
  /** Makes these tasks' reminders alert again at `until`. Says how many were snoozed, already done, gone, or had their reminder changed. */
  snoozeTasks: (ids: readonly string[], until: Date, expected?: Readonly<Record<string, unknown>>) => { snoozed: number; alreadyDone: number; missing: number; changed: number };
  toggleImportant: (id: string) => void;
  toggleMyDay: (id: string) => void;
  togglePin: (id: string) => void;
  toggleGlobalPin: (id: string) => void;
  addSubTask: (taskId: string, title: string) => void;
  toggleSubTask: (taskId: string, subTaskId: string) => void;
  deleteSubTask: (taskId: string, subTaskId: string) => void;
  /** Moves a step one place up (-1) or down (1). Does nothing at either end. */
  moveSubTask: (taskId: string, subTaskId: string, direction: -1 | 1) => void;
  processRepeatingTasks: () => void;
  /** Moves a task to where it is in `shownIds`: the tasks of its list that are on screen, in their new order */
  moveTask: (taskId: string, shownIds: readonly string[]) => void;
  
  // List actions
  addList: (name: string, color?: string, emoji?: string, groupId?: string | null) => void;
  updateList: (id: string, updates: Partial<TaskList>) => void;
  deleteList: (id: string) => void;
  /** Makes a copy of a list with all its tasks, right after the original. Returns the new list's id, or null when there was nothing to copy. */
  duplicateList: (id: string) => string | null;
  /** Moves a list to the end of a group (null: out of any group) */
  moveListToGroup: (listId: string, groupId: string | null) => void;
  /** Moves a list right before or right after another one of that group, or to its end without either */
  moveListToPosition: (listId: string, targetGroupId: string | null, beforeListId?: string, afterListId?: string) => void;
  
  // Group actions
  addGroup: (name: string, color?: string, emoji?: string, overrideListIcons?: boolean) => void;
  updateGroup: (id: string, updates: Partial<ListGroup>) => void;
  deleteGroup: (id: string, moveListsToGroupId?: string | null) => void;
  /** Puts a group in the place of another one; the ones in between move by one */
  moveGroup: (id: string, overId: string) => void;
  toggleGroupCollapsed: (id: string) => void;
  
  // Category actions
  addCategory: (name: string, color?: string, emoji?: string, description?: string) => Category;
  updateCategory: (id: string, updates: Partial<Category>) => void;
  deleteCategory: (id: string) => void;
  /** Puts a tag in the place of another one; the ones in between move by one */
  moveCategory: (id: string, overId: string) => void;
  assignTaskToCategory: (taskId: string, categoryId: string) => void;
  removeTaskFromCategory: (taskId: string, categoryId: string) => void;
  assignTaskToCategories: (taskId: string, categoryIds: string[]) => void;
  
  // Time preset actions
  addCustomTimePreset: (label: string, hour: number, minute: number) => void;
  removeCustomTimePreset: (id: string) => void;
  removeBuiltInPreset: (id: string) => void;
  restoreBuiltInPreset: (id: string) => void;
  
  // View actions
  setView: (view: ViewType, listId?: string, categoryId?: string) => void;
  setSearchQuery: (query: string) => void;
  toggleDarkMode: () => void;
  setThemePreference: (preference: ThemePreference) => void;
  /** The device's light/dark setting changed: update what is shown, when the preference is "system" */
  syncSystemTheme: () => void;
  setRowDensity: (density: RowDensity) => void;
  toggleSidebar: () => void;
  /** Writes a save that is still waiting. Call before anything that reads storage or leaves the page. */
  flushPendingSave: () => void;

  // Backup and reset (Settings > Data)
  /** The text of a backup file with everything the app keeps */
  exportBackup: () => string;
  /** Replaces all data with a checked backup; the old data is kept so the import can be undone */
  importBackup: (data: BackupData, options?: { saveUndoCopy?: boolean; keepView?: boolean }) => CommitResult;
  /** Puts back the data from just before the last import */
  restorePreviousData: () => CommitResult;
  hasPreviousData: () => boolean;
  /**
   * Another window of the app saved: follow it. Returns what happened (see stores/task/windowSyncActions.ts).
   */
  adoptStoredData: () => AdoptResult;
  /** Takes in what other windows saved and writes what waits here. True when storage then holds exactly what the app shows. */
  settle: () => boolean;
  /** Another window removed all data: stop saving until the page reloads (the caller reloads it) */
  stopSaving: () => void;
  /** Removes all data from this browser. The page must be reloaded afterwards. */
  removeAllData: () => CommitResult;
  
  // Getters
  getFilteredTasks: (filter?: TaskFilter) => Task[];
  getTasksForCurrentView: () => Task[];
  getTaskCountForList: (listId: string) => number;
  getListsInGroup: (groupId: string | null) => TaskList[];
  getGroupedLists: () => { group: ListGroup | null; lists: TaskList[] }[];
  getGroupForList: (listId: string) => ListGroup | null;
  getTaskCountForCategory: (categoryId: string) => number;
  getCategoriesForTask: (taskId: string) => Category[];
}

/**
 * What every group of actions gets from the store, so they all save and freeze the same way.
 * The groups live in this folder; `stores/taskStore.ts` joins them into the one store.
 */
export interface StoreContext {
  set: StoreApi<TaskStore>['setState'];
  get: () => TaskStore;
  /** Ask for a save soon (saves are collected, see utils/writeScheduler.ts) */
  saveState: () => void;
  /** Write a waiting save now */
  flushWrites: () => void;
  /** Stop saving until the page reloads (after "remove all data" or an undone import) */
  freezePersistence: () => void;
  /** What is written to storage, in one place so saving and importing can't drift apart */
  toPersistedState: (state: AppState) => AppState;
  /** True when the tasks, lists, groups, tags or time presets changed since the last successful write (moving to another list alone does not count; a failed save still counts) */
  hasUnsavedData: () => boolean;
  /** The data as storage last held it, as far as this window knows: what it and another window both started from */
  savedData: () => Data;
  /** Says what storage holds (after following another window, or an import): what the store holds now, or `data` */
  markDataSaved: (data?: Data) => void;
  /** True once saving has stopped for good (the page is about to reload) */
  isPersistenceFrozen: () => boolean;
}
