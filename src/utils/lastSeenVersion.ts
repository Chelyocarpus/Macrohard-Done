/**
 * Which version of the app this device last showed "What's new" for. It is per device (not per profile), like the theme.
 * Plain functions over a tiny storage interface, so they can be tested with a fake.
 */
import { compareVersions, isVersion } from './changelog.ts';
import type { KeyValueStorage } from './profiles.ts';

export const LAST_SEEN_VERSION_KEY = 'todo-clone-last-seen-version';

/** The browser's storage, or null when it is blocked (some browsers throw when site data is switched off) */
export function browserStorage(): KeyValueStorage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

/** The version last seen, or null when none was saved, the value is not a version, or storage can't be read */
export function readLastSeenVersion(storage: KeyValueStorage): string | null {
  try {
    const value = storage.getItem(LAST_SEEN_VERSION_KEY);
    return isVersion(value) ? value : null;
  } catch {
    return null;
  }
}

export type StartDecision =
  /** Nothing saved yet: this device has never run a version with this feature. Remember the version, show nothing. */
  | 'first-visit'
  /** A newer version than the one last seen is running */
  | 'show'
  /** Same version, or an older one (a tab or copy that is behind): nothing to do */
  | 'none';

export function decideOnStart(lastSeen: string | null, current: string): StartDecision {
  if (!isVersion(current)) return 'none';
  if (lastSeen === null) return 'first-visit';
  return compareVersions(current, lastSeen) > 0 ? 'show' : 'none';
}

/**
 * Remembers that this version (and everything before it) has been shown.
 *
 * Robustness / pitfalls guarded against:
 * - Storage that is full, blocked or switched off: the write is wrapped in try/catch and the function returns false, so the
 *   caller can skip the dialog instead of showing it again on every start.
 * - A browser that accepts the write but drops it: the value is read back, so `true` means it is really there.
 * - The saved version going backwards: an older tab or a rolled-back copy asking to save an older version than the one
 *   saved changes nothing (and returns true, because the saved one already covers it). A saved version never gets lower.
 * - A value that is not a version never reaches storage.
 * - Two tabs starting at the same moment: storage has no compare-and-set, so both can read the old value, both show the
 *   dialog once, and both write the same version. That costs one extra dialog and no wrong state. A lower version
 *   can only land in the gap between this read and write if an older copy saves in that same instant.
 */
export function markVersionSeen(storage: KeyValueStorage, version: string): boolean {
  if (!isVersion(version)) return false;
  try {
    const saved = readLastSeenVersion(storage);
    if (saved !== null && compareVersions(saved, version) >= 0) return true;
    storage.setItem(LAST_SEEN_VERSION_KEY, version);
    return storage.getItem(LAST_SEEN_VERSION_KEY) === version;
  } catch {
    return false;
  }
}
