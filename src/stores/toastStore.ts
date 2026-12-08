import { create } from 'zustand';
import { generateId } from '../utils/id.ts';
import type { Toast } from '../types/index.ts';

interface ToastStore {
  toasts: Toast[];
  addToast: (toast: Omit<Toast, 'id' | 'createdAt'>) => void;
  removeToast: (id: string) => void;
  clearAllToasts: () => void;
  // Convenience methods for common toast types
  showSuccess: (title: string, description?: string, duration?: number) => void;
  showError: (title: string, description?: string, duration?: number) => void;
  showWarning: (title: string, description?: string, duration?: number) => void;
  showInfo: (title: string, description?: string, duration?: number) => void;
  /** A toast with an "Undo" button. Pressing it runs `onUndo` once and closes the toast. */
  showUndo: (title: string, description: string, onUndo: () => void, duration?: number) => void;
  /** Presses the newest visible "Undo" button (Ctrl/Cmd+Z). Returns false when there is nothing to undo. */
  undoLatest: () => boolean;
}

// How long messages stay at the "Normal" setting (Settings > Appearance can make them longer, or keep them until closed).
// 6 seconds was too short for someone who reads slowly, so: 8 seconds, errors 10, and 15 for a message with an Undo
// button, because Undo is the one a person must not miss.
export const DEFAULT_DURATION = 8000;
export const ERROR_DURATION = 10000;
export const UNDO_DURATION = 15000;

/** Most messages on screen at once; adding another closes the oldest, so a burst never covers the page. */
export const MAX_VISIBLE_TOASTS = 3;

/**
 * Whether a message must be kept: it has a button the person may still need (Undo, a reminder's Snooze and Done), or
 * it never closes by itself. A missing or zero duration means "stays until closed" (the same rule as `messageDuration`
 * in utils/displayPrefs.ts), so those count too.
 */
export function isSticky(toast: Toast): boolean {
  return !!toast.action || !!toast.secondaryAction || (toast.buttonGroups?.length ?? 0) > 0 || !toast.duration || toast.duration <= 0;
}

/**
 * Adds a message to the list.
 * - Pitfall: the same message many times in a row (three quick "Added to My Day") stacked up as identical cards.
 *   A plain message equal to one already shown replaces it, so one card remains and its timer starts again.
 * - Pitfall: a burst of different messages covering the page. The list is cut to MAX_VISIBLE_TOASTS, dropping the
 *   oldest plain message first.
 * - Pitfall: losing something the person still has to act on. A message with buttons (Undo, a reminder's Snooze and
 *   Done) or one that stays until closed is never merged and never dropped, so a deleted task can still be undone and
 *   a reminder is not lost. If only such messages remain, the list may be longer than MAX_VISIBLE_TOASTS.
 * Pure: takes the current list and returns the new one.
 */
export function pushToast(current: Toast[], toast: Toast): Toast[] {
  const same = (other: Toast) => !isSticky(toast) && !isSticky(other) && other.title === toast.title && other.description === toast.description && other.variant === toast.variant;
  const next = [...current.filter((other) => !same(other)), toast];
  while (next.length > MAX_VISIBLE_TOASTS) {
    const drop = next.findIndex((other, index) => !isSticky(other) && index < next.length - 1);
    if (drop === -1) break; // everything left needs an answer: keep it all
    next.splice(drop, 1);
  }
  return next;
}

export const useToastStore = create<ToastStore>()((set, get) => ({
  toasts: [],

  addToast: (toastData) => {
    const toast: Toast = {
      id: generateId(),
      createdAt: new Date(),
      duration: toastData.duration ?? (toastData.variant === 'error' ? ERROR_DURATION : DEFAULT_DURATION),
      ...toastData,
    };

    set((state) => ({
      toasts: pushToast(state.toasts, toast),
    }));
  },

  removeToast: (id) => {
    set((state) => ({
      toasts: state.toasts.filter((toast) => toast.id !== id),
    }));
  },

  clearAllToasts: () => {
    set({ toasts: [] });
  },

  // Convenience methods
  showSuccess: (title, description, duration) => {
    get().addToast({
      title,
      description,
      variant: 'success',
      duration: duration ?? DEFAULT_DURATION,
    });
  },

  showError: (title, description, duration) => {
    get().addToast({
      title,
      description,
      variant: 'error',
      duration: duration ?? ERROR_DURATION,
    });
  },

  showWarning: (title, description, duration) => {
    get().addToast({
      title,
      description,
      variant: 'warning',
      duration: duration ?? DEFAULT_DURATION,
    });
  },

  showInfo: (title, description, duration) => {
    get().addToast({
      title,
      description,
      variant: 'info',
      duration: duration ?? DEFAULT_DURATION,
    });
  },

  showUndo: (title, description, onUndo, duration) => {
    const id = generateId();
    let used = false;
    set((state) => ({
      toasts: pushToast(state.toasts, {
        id,
        createdAt: new Date(),
        title,
        description,
        variant: 'info',
        duration: duration ?? UNDO_DURATION,
        action: {
          label: 'Undo',
          // A double click must not run the undo twice
          onClick: () => {
            if (used) return;
            used = true;
            get().removeToast(id);
            onUndo();
          },
        },
      }),
    }));
  },

  /**
   * Robustness / pitfalls guarded against:
   * - Nothing to undo (the Undo message already closed): returns false and changes nothing, so the key
   *   press can fall through to the browser.
   * - Pressed twice quickly: the button's own once-only guard in `showUndo` makes the second press a
   *   no-op, and the toast is removed with the first.
   * - Only a toast whose button is labelled "Undo" counts, so another kind of toast action is never run.
   * - The newest undo wins, matching the order a person expects from Ctrl+Z.
   */
  undoLatest: () => {
    const latest = [...get().toasts].reverse().find((toast) => toast.action?.label === 'Undo');
    if (!latest?.action) return false;
    latest.action.onClick();
    return true;
  },
}));
