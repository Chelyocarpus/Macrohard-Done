import type { AppState } from '../types/index.ts';
import { useToastStore } from '../stores/toastStore.ts';
import { keysFor, readActiveProfileId } from './profiles.ts';

/**
 * The profile this tab works in. Read once when the app loads and never changed afterwards: switching profiles
 * reloads the page (see stores/profileStore.ts), so every save in this tab goes to the same profile's keys and can't
 * end up in another profile's data.
 */
export const ACTIVE_PROFILE_ID: string = readActiveProfileId(typeof localStorage === 'undefined' ? undefined : localStorage);

const PROFILE_KEYS = keysFor(ACTIVE_PROFILE_ID);

/** Where the active profile's data is saved (the first profile keeps the names from before profiles existed) */
export const STORAGE_KEY = PROFILE_KEYS.data;
export const CORRUPT_BACKUP_KEY = PROFILE_KEYS.corrupt;
/** The copy of the data kept just before an import replaced it (so the import can be undone) */
export const PREVIOUS_DATA_KEY = PROFILE_KEYS.backup;
/** A note that belongs to the saved data: which account it was last synced with, and when (see sync/syncToken.ts) */
export const SYNC_META_KEY = PROFILE_KEYS.syncMeta;
/** Which reminders this device has already alerted for the active profile (never synced: every device alerts for itself) */
export const REMINDERS_DELIVERED_KEY = PROFILE_KEYS.reminders;

/** Every key the app saves the active profile's data under (see utils/backup.ts) */
export const STORAGE_KEYS = { data: STORAGE_KEY, backup: PREVIOUS_DATA_KEY, extra: [CORRUPT_BACKUP_KEY, SYNC_META_KEY, REMINDERS_DELIVERED_KEY] as const };

// Minimum time between "could not save" toasts so a failing autosave can't flood the UI.
const SAVE_ERROR_TOAST_INTERVAL_MS = 30_000;
let lastSaveErrorToastAt = 0;

/** The saved text as this window last read or wrote it */
let knownText: string | null = null;
/** True when that text held every part of the data */
let knownWhole = false;

/** The saved data is there, whole, and as this window last read or wrote it */
export function storageIsCurrent(): boolean {
  return knownWhole && knownText !== null && !savedElsewhere() && !removedElsewhere();
}

/** Something else than `saveToStorage` wrote the whole data (an import) */
export function rememberSaved(text: string): void {
  knownText = text;
  knownWhole = true;
}

/**
 * Forgets that the saved data was synced. Needed when it is gone, damaged or put back to an older state: compared with what was synced
 * last, everything it lacks would look deleted, and would then be deleted in the account too. Without the note nothing is.
 */
export function forgetSync(): void {
  try { localStorage.removeItem(SYNC_META_KEY); } catch { /* storage that can't be written can't hold the data either */ }
}

/**
 * True when storage holds something this window has neither read nor written: another window saved, and the browser has
 * not told this one yet. Checked right before a save, so the save can take that in instead of overwriting it.
 * (The browser offers no lock here: two windows that write in the very same instant can still miss each other.)
 */
export function savedElsewhere(): boolean {
  return knownTextDiffers((text) => text !== null);
}

/** True when the saved data this window knew is gone: another window removed it, or the browser's storage was cleared */
export function removedElsewhere(): boolean {
  return knownTextDiffers((text) => text === null);
}

function knownTextDiffers(matches: (text: string | null) => boolean): boolean {
  try {
    const text = localStorage.getItem(STORAGE_KEY);
    return text !== knownText && matches(text);
  } catch {
    return false; // can't tell: the save itself reports what is wrong
  }
}

/**
 * Persist the app state to localStorage.
 *
 * Robustness / pitfalls guarded against:
 * - Dates: JSON.stringify calls Date.prototype.toJSON *before* any replacer runs, so dates are
 *   stored as ISO strings. They are turned back into Date objects explicitly in
 *   `reviveAppState` on load (a replacer/reviver pair can never round-trip them).
 * - Quota exceeded / storage disabled (private mode, blocked site data): the write is wrapped in
 *   try/catch, reports failure through the return value, and tells the user (rate limited) instead
 *   of failing silently in the console.
 * - A failed write never throws into the caller, so in-memory state stays usable.
 *
 * @returns true when the data was written, false otherwise.
 */
export function saveToStorage(data: AppState): boolean {
  try {
    const text = JSON.stringify(data);
    localStorage.setItem(STORAGE_KEY, text);
    rememberSaved(text);
    return true;
  } catch (error) {
    console.error('Failed to save to localStorage:', error);
    const now = Date.now();
    if (now - lastSaveErrorToastAt > SAVE_ERROR_TOAST_INTERVAL_MS) {
      lastSaveErrorToastAt = now;
      useToastStore
        .getState()
        .showError('Could not save changes', 'Your latest changes may be lost if you close this tab.');
    }
    return false;
  }
}

/** Convert a stored value to a Date, or undefined when it is missing or not a valid date. */
export function toDate(value: unknown): Date | undefined {
  if (value === null || value === undefined || value === '') return undefined;
  // Legacy tagged form: { __type: 'Date', value: '...' }
  if (typeof value === 'object' && !(value instanceof Date)) {
    const tagged = value as { __type?: unknown; value?: unknown };
    if (tagged.__type === 'Date') return toDate(tagged.value);
    return undefined;
  }
  if (typeof value !== 'string' && typeof value !== 'number' && !(value instanceof Date)) return undefined;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? undefined : date;
}

/** Like toDate, but for required fields: falls back to "now" so the app never sees an invalid date. */
function toRequiredDate(value: unknown): Date {
  return toDate(value) ?? new Date();
}

type Raw = Record<string, unknown>;

function mapArray<T>(value: unknown, map: (item: Raw) => T): T[] | undefined {
  if (!Array.isArray(value)) return undefined;
  return value
    .filter((item): item is Raw => !!item && typeof item === 'object')
    .map(map);
}

/**
 * Turn the plain JSON read from storage back into state with real Date objects.
 * Only the fields that are dates are touched; everything else passes through unchanged.
 */
function reviveAppState(raw: Raw): Partial<AppState> {
  const state = { ...raw } as Raw;
  // A list of things that is not a list counts as missing, so the caller's default applies
  knownWhole = true;
  for (const key of ['tasks', 'lists', 'listGroups', 'categories', 'customTimePresets', 'disabledBuiltInPresets']) {
    if (Array.isArray(state[key])) continue;
    delete state[key];
    knownWhole = false;
  }

  const tasks = mapArray(raw.tasks, (task) => ({
    ...task,
    dueDate: toDate(task.dueDate),
    reminder: toDate(task.reminder),
    snoozedUntil: toDate(task.snoozedUntil),
    createdAt: toRequiredDate(task.createdAt),
    updatedAt: toRequiredDate(task.updatedAt),
    steps: mapArray(task.steps, (step) => ({ ...step, createdAt: toRequiredDate(step.createdAt) })),
  }));
  if (tasks) state.tasks = tasks;

  for (const key of ['lists', 'listGroups', 'customTimePresets'] as const) {
    const items = mapArray(raw[key], (item) => ({ ...item, createdAt: toRequiredDate(item.createdAt), updatedAt: toDate(item.updatedAt), movedAt: toDate(item.movedAt) }));
    if (items) state[key] = items;
  }

  const categories = mapArray(raw.categories, (category) => ({
    ...category,
    createdAt: toRequiredDate(category.createdAt),
    updatedAt: toRequiredDate(category.updatedAt),
    movedAt: toDate(category.movedAt),
  }));
  if (categories) state.categories = categories;

  return state as Partial<AppState>;
}

/**
 * Load the persisted app state.
 *
 * Robustness / pitfalls guarded against:
 * - Corrupt or truncated JSON: the raw string is copied to a backup key *before* returning null,
 *   because the caller will start from defaults and the next autosave would otherwise overwrite it.
 * - Valid JSON that is not an object (e.g. `"x"` or `[]`) is treated as corrupt.
 * - Dates stored as strings are revived explicitly; invalid dates become undefined (optional
 *   fields) or "now" (required fields) instead of Invalid Date objects.
 * - Missing array fields stay missing so the caller's defaults apply.
 * - Data that is gone, damaged or not whole no longer counts as synced (`forgetSync`), or syncing would delete in the
 *   account what was lost here.
 */
export function loadFromStorage(): Partial<AppState> | null {
  let serializedData: string | null = null;
  try {
    serializedData = localStorage.getItem(STORAGE_KEY);
    knownText = serializedData;
    knownWhole = false;
    if (!serializedData) {
      forgetSync();
      return null;
    }

    const parsed: unknown = JSON.parse(serializedData);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('Stored data is not an object');
    }
    const state = reviveAppState(parsed as Raw);
    if (!knownWhole) forgetSync();
    return state;
  } catch (error) {
    console.error('Failed to load from localStorage:', error);
    if (serializedData) {
      keepCorruptCopy();
      forgetSync();
    }
    return null;
  }
}

/** True when a copy of earlier data is kept next to the saved data: damaged data, or the data from before an import */
export function hasKeptCopy(): boolean {
  try {
    return [CORRUPT_BACKUP_KEY, PREVIOUS_DATA_KEY].some((key) => localStorage.getItem(key) !== null);
  } catch {
    return true; // can't tell
  }
}

/** Copies the saved text aside before something is written over it that could not take it in */
export function keepCorruptCopy(): void {
  try {
    const text = localStorage.getItem(STORAGE_KEY);
    if (text) localStorage.setItem(CORRUPT_BACKUP_KEY, text);
  } catch {
    // Backup is best effort; nothing more we can do if storage is full or unavailable.
  }
}

// Kept here so existing imports keep working; the generator itself lives in utils/id.ts (toasts use it too)
export { generateId } from './id.ts';
