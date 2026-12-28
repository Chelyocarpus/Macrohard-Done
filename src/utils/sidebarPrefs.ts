/**
 * Where the sidebar sits and how wide it is (drag its edge or its grip, or Settings > Appearance). Both are per device and
 * shared by all profiles, like the text size. Plain functions over a tiny storage interface, so they can be tested with a fake.
 */
import type { KeyValueStorage } from './profiles.ts';

export const SIDEBAR_PREFS_KEY = 'todo-clone-sidebar';

export type SidebarSide = 'left' | 'right';

export interface SidebarPrefs {
  side: SidebarSide;
  /** Width in pixels of the sidebar with labels (the icon-only one has a fixed width) */
  width: number;
}

/** Narrow enough to give the tasks room, wide enough for "Lists" with their counts */
export const SIDEBAR_MIN_WIDTH = 200;
/** In the narrowest wide window (1100px) with the details open this still leaves 400px for the tasks */
export const SIDEBAR_MAX_WIDTH = 340;
export const SIDEBAR_DEFAULT_WIDTH = 260;

export const DEFAULT_SIDEBAR_PREFS: SidebarPrefs = { side: 'left', width: SIDEBAR_DEFAULT_WIDTH };

export const otherSide = (side: SidebarSide): SidebarSide => (side === 'left' ? 'right' : 'left');

/** A whole number of pixels inside the limits; anything that is not a number becomes the default */
export function clampSidebarWidth(width: unknown): number {
  if (typeof width !== 'number' || !Number.isFinite(width)) return SIDEBAR_DEFAULT_WIDTH;
  return Math.min(SIDEBAR_MAX_WIDTH, Math.max(SIDEBAR_MIN_WIDTH, Math.round(width)));
}

/** The width after the inner edge moved `dx` pixels to the right: a sidebar on the left grows with it, one on the right shrinks */
export const resizedWidth = (startWidth: number, dx: number, side: SidebarSide): number =>
  clampSidebarWidth(startWidth + (side === 'left' ? dx : -dx));

/** Turns saved settings into preferences. A damaged value becomes the default for that one setting. */
export function parseSidebarPrefs(value: unknown): SidebarPrefs {
  const raw = value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  return { side: raw.side === 'right' ? 'right' : 'left', width: clampSidebarWidth(raw.width) };
}

/** Reads the settings. Never throws; unreadable or missing settings give the defaults. */
export function readSidebarPrefs(storage: KeyValueStorage): SidebarPrefs {
  try {
    const text = storage.getItem(SIDEBAR_PREFS_KEY);
    if (text) return parseSidebarPrefs(JSON.parse(text));
  } catch {
    // fall through to the defaults
  }
  return { ...DEFAULT_SIDEBAR_PREFS };
}

/**
 * Saves the settings and reads them back.
 *
 * Robustness / pitfalls guarded against:
 * - Storage that is full, blocked or switched off: returns false instead of throwing, so the caller can say so.
 * - A browser that accepts the write but drops it: the value is read back, so `true` means it is really there.
 * - A bad value never reaches storage: the settings are cleaned with `parseSidebarPrefs` first.
 */
export function writeSidebarPrefs(storage: KeyValueStorage, prefs: SidebarPrefs): boolean {
  try {
    const text = JSON.stringify(parseSidebarPrefs(prefs));
    storage.setItem(SIDEBAR_PREFS_KEY, text);
    return storage.getItem(SIDEBAR_PREFS_KEY) === text;
  } catch {
    return false;
  }
}
