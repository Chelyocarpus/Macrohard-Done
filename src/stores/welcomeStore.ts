import { create } from 'zustand';
import { browserStorage } from '../utils/lastSeenVersion.ts';
import { addTaskFromText } from '../utils/addTaskFromText.ts';
import { WELCOME_EXAMPLE_TEXT, dismissWelcome, isWelcomeDismissalEvent, isWelcomeDismissed } from '../utils/welcome.ts';
import { useTaskStore } from './taskStore.ts';

/**
 * Whether the welcome card on a first, empty My Day page has been dismissed on this device. It is read once when the app
 * starts; the card hides at once when dismissed, even when the choice could not be saved (it then returns on the next visit).
 */
interface WelcomeState {
  dismissed: boolean;
  /** Hides the card for good (on this device) */
  dismiss: () => void;
  /** Adds the example task, then hides the card. Does nothing when the card is already gone. */
  addExample: () => void;
}

export const useWelcomeStore = create<WelcomeState>()((set, get) => ({
  dismissed: isWelcomeDismissed(browserStorage()),

  /**
   * Robustness / pitfalls guarded against:
   * - Pressed twice, or called by the watcher and a button in the same moment: the first call sets the flag, later calls return
   *   at once, so storage is written at most once per visit.
   * - Storage that is full, blocked or switched off: the card still hides for this visit (the flag is set before the write, and
   *   `dismissWelcome` never throws); it returns on the next visit.
   * - A browser that drops the write: `dismissWelcome` reads it back and reports false, which only means the card may return.
   */
  dismiss: () => {
    if (get().dismissed) return;
    set({ dismissed: true });
    dismissWelcome(browserStorage());
  },

  /**
   * Robustness / pitfalls guarded against:
   * - A double click: the first press hides the card in the same step as it adds the task, and a press that finds the card
   *   already gone returns at once, so the example is added at most once.
   * - The task could not be added (the add bar logic has already shown why): the card stays, so the person can try again or
   *   dismiss it. It is hidden only after a task really exists.
   * - Storage that can't be written: the card still hides for this visit (see `dismiss`); the task is not affected.
   * - Another window of the app already used or dismissed the card: this window's flag is only read when the app starts, so
   *   the saved flag is read again right before adding, and a window that finds it set adds nothing and hides its card. Storage
   *   has no compare-and-set, so two windows pressing within the same instant can still both add; the task syncing
   *   between windows then dismisses the card in each (see `startWelcomeWatch`).
   */
  addExample: () => {
    if (get().dismissed) return;
    if (isWelcomeDismissed(browserStorage())) {
      set({ dismissed: true });
      return;
    }
    if (!addTaskFromText(WELCOME_EXAMPLE_TEXT)) return;
    get().dismiss();
  },
}));

let watching = false;

/**
 * Dismisses the card for good as soon as the profile in use has a task, on whatever page it was added or arrived. Called once
 * from main.tsx. Calling it again does nothing.
 *
 * Someone who already has tasks (an earlier user after an update, a new device whose sync just delivered some, a first task typed
 * on the Tasks page) is not new, and must not see a welcome later if they delete everything.
 *
 * Robustness / pitfalls guarded against:
 * - Tasks that were there before the app started: checked once straight away, not only on the next change.
 * - Tasks that appear on any page (add bar, Quick Add, a share link, sync, another tab): it follows the task store, not a page,
 *   so it can't miss a route.
 * - Called twice: one subscription and one listener only.
 * - Another window dismisses the card: the browser's `storage` event (sent to the other windows only) hides the card here
 *   too, without a second write. Without it a second window would keep showing the card until it was reloaded.
 * - A change that leaves the profile empty (delete everything, switch to an empty profile) never brings the card back: the
 *   flag only goes one way.
 */
export function startWelcomeWatch(): void {
  if (watching) return;
  watching = true;
  const dismissIfTasks = () => {
    if (useTaskStore.getState().tasks.length > 0) useWelcomeStore.getState().dismiss();
  };
  dismissIfTasks();
  useTaskStore.subscribe((state, previous) => {
    if (state.tasks !== previous.tasks) dismissIfTasks();
  });
  if (typeof window !== 'undefined') {
    window.addEventListener('storage', (event) => {
      if (isWelcomeDismissalEvent(event) && !useWelcomeStore.getState().dismissed) useWelcomeStore.setState({ dismissed: true });
    });
  }
}
