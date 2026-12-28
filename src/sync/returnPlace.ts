/**
 * Remembering where in the app the person was before GitHub sign-in sends them away, so they come back to the same page.
 * The returning address has to be the plain app address (no `#/...`), so the place is kept in this tab's session storage.
 *
 * Robustness / pitfalls guarded against:
 * - Single use: `takeReturnPlace` removes the entry whatever it finds, so a later reload or another sign-in never replays it.
 * - Old entries (the redirect was blocked or abandoned, then a different sign-in comes back much later) are dropped after
 *   `MAX_AGE_MS`, never applied.
 * - Only real app places are kept (`#/my-day`, `#/list/<id>` ... via `isRouteHash`) and only short ones: an add link, a
 *   sign-in value, any other hash, or a 10,000 character hash is not saved, and a tampered entry is not trusted on the way back.
 * - Storage that is full, blocked or missing (private mode) never throws: the place is simply not kept, and sign-in works.
 * - A place that no longer exists (deleted list) is handled by the router, which falls back to My Day.
 */
import { isRouteHash } from '../utils/routes.ts';

const KEY = 'done-return-place';
const MAX_AGE_MS = 10 * 60 * 1000;
const MAX_LENGTH = 200;

export interface PlaceStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/** Keeps `hash` (for example "#/list/abc") for the coming return. Returns whether it was kept. */
export function saveReturnPlace(storage: PlaceStorage | null, hash: string, now: number): boolean {
  if (!storage || !isRouteHash(hash) || hash.length > MAX_LENGTH) return false;
  try {
    storage.setItem(KEY, JSON.stringify({ hash, at: now }));
    return true;
  } catch {
    return false;
  }
}

/** Forgets any kept place (the redirect did not happen) */
export function clearReturnPlace(storage: PlaceStorage | null): void {
  try { storage?.removeItem(KEY); } catch { /* nothing to do */ }
}

/** The kept place, once. Null when there is none, it is too old, or it does not look like an app place. */
export function takeReturnPlace(storage: PlaceStorage | null, now: number): string | null {
  if (!storage) return null;
  let raw: string | null;
  try {
    raw = storage.getItem(KEY);
    storage.removeItem(KEY);
  } catch {
    return null;
  }
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as { hash?: unknown; at?: unknown };
    if (typeof parsed.hash !== 'string' || typeof parsed.at !== 'number') return null;
    if (now - parsed.at > MAX_AGE_MS || now < parsed.at - 60_000) return null;
    return isRouteHash(parsed.hash) && parsed.hash.length <= MAX_LENGTH ? parsed.hash : null;
  } catch {
    return null;
  }
}
