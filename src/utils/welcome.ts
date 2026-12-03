/**
 * The welcome card on a first, empty My Day page. Whether it was dismissed is per device (not per profile), like the theme.
 * Plain functions over a tiny storage interface, so they can be tested with a fake.
 */
import type { KeyValueStorage } from './profiles.ts';

export const WELCOME_DISMISSED_KEY = 'todo-clone-welcome-dismissed';

/** What "Add an example task" types into the add bar. It shows the day word and the `!` in one short line. */
export const WELCOME_EXAMPLE_TEXT = 'Call Mom tomorrow !';

/** True when the card was dismissed on this device. Never throws; storage that can't be read means "not dismissed". */
export function isWelcomeDismissed(storage: KeyValueStorage | null): boolean {
  if (!storage) return false;
  try {
    return storage.getItem(WELCOME_DISMISSED_KEY) === '1';
  } catch {
    return false;
  }
}

/**
 * Remembers that the card was dismissed and reads it back.
 *
 * Robustness / pitfalls guarded against:
 * - Storage that is full, blocked or switched off (private mode on some browsers): the write is wrapped in try/catch and
 *   the function returns false, so the caller still hides the card for this visit (it comes back on the next one).
 * - A browser that accepts the write but drops it: the value is read back, so `true` means it is really there.
 * - Pressed twice, or dismissed in two tabs: the value is always the same `'1'`, so repeating it changes nothing.
 */
export function dismissWelcome(storage: KeyValueStorage | null): boolean {
  if (!storage) return false;
  try {
    storage.setItem(WELCOME_DISMISSED_KEY, '1');
    return storage.getItem(WELCOME_DISMISSED_KEY) === '1';
  } catch {
    return false;
  }
}

/**
 * True when a browser `storage` event says another window of the app has just dismissed the card. The event fires only in
 * the OTHER windows of the same browser profile, so this is how they hear about it. Removing all site data (a null key) or
 * any other key is not a dismissal.
 */
export function isWelcomeDismissalEvent(event: { key: string | null; newValue: string | null }): boolean {
  return event.key === WELCOME_DISMISSED_KEY && event.newValue === '1';
}

/**
 * Whether the page shows the welcome card instead of the plain empty message. Only on My Day, only while the profile
 * has no task at all (a person who has tasks elsewhere is not new), not while a tag filter is the reason the page is
 * empty, and not once it was dismissed.
 */
export function shouldShowWelcome(input: { view: string; tagFiltered: boolean; taskCount: number; dismissed: boolean }): boolean {
  return input.view === 'my-day' && !input.tagFiltered && input.taskCount === 0 && !input.dismissed;
}
