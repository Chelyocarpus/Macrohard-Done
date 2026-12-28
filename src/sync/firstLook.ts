import type { KeyValueStorage } from '../utils/profiles.ts';

/** The accounts this device showed the first look for, newest last. Per device, not per profile. */
export const FIRST_LOOK_KEY = 'todo-clone-account-first-look';
/** More than anyone makes in the one day an account counts as new, and small enough to keep */
const MAX_KEPT = 20;

/**
 * Answers whether to show a new account its first look now, and remembers that it was shown.
 *
 * Robustness / pitfalls guarded against:
 * - Showing it again at every start: `true` is given only after the note was written and read back. Storage that is full, blocked
 *   or drops the write means it is not shown at all; the same window is always open to them under their name.
 * - Several new accounts on this device: the ids are kept side by side, so each gets its own first look, and going back to an
 *   earlier one does not show it again. Only the newest MAX_KEPT stay.
 * - Two tabs at the same moment can both show it once. That costs a second click and changes nothing.
 */
export function takeFirstLook(storage: KeyValueStorage | null, userId: string): boolean {
  if (!storage) return false;
  try {
    const shown = (storage.getItem(FIRST_LOOK_KEY) ?? '').split(' ').filter(Boolean);
    if (shown.includes(userId)) return false;
    const next = [...shown, userId].slice(-MAX_KEPT).join(' ');
    storage.setItem(FIRST_LOOK_KEY, next);
    return storage.getItem(FIRST_LOOK_KEY) === next;
  } catch {
    return false;
  }
}
