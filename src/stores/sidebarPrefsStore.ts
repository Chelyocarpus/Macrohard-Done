import { create } from 'zustand';
import { useToastStore } from './toastStore.ts';
import {
  DEFAULT_SIDEBAR_PREFS,
  SIDEBAR_PREFS_KEY,
  clampSidebarWidth,
  readSidebarPrefs,
  writeSidebarPrefs,
  type SidebarPrefs,
  type SidebarSide,
} from '../utils/sidebarPrefs.ts';

/**
 * This device's sidebar: which side it is on and how wide it is. The width goes to the page as `--sidebar-width`, so
 * dragging the edge moves the sidebar and the tasks beside it without drawing every task again.
 */
interface SidebarPrefsState extends SidebarPrefs {
  /** While the edge is being dragged: `width` is a preview that is not saved yet */
  resizing: boolean;
  setSide: (side: SidebarSide) => void;
  /** Sets and saves the width */
  setWidth: (width: number) => void;
  /** Shows a width without saving it; `setWidth` ends the preview by saving, `cancelResize` by going back */
  previewWidth: (width: number) => void;
  /** Ends a preview without saving: back to the saved width */
  cancelResize: () => void;
}

const storage = (): Storage | null => {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null; // some browsers throw when site data is blocked
  }
};

/** Shows the width on the page, and marks a drag of the edge (index.css then switches the slow width change off) */
function applyToPage(width: number, resizing: boolean): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  root.style.setProperty('--sidebar-width', `${width}px`);
  root.toggleAttribute('data-sidebar-resizing', resizing);
}

const initial: SidebarPrefs = (() => {
  const store = storage();
  return store ? readSidebarPrefs(store) : { ...DEFAULT_SIDEBAR_PREFS };
})();
applyToPage(initial.width, false); // before the first draw, so the page never shows in the wrong width first

export const useSidebarPrefsStore = create<SidebarPrefsState>()((set, get) => {
  /** The last width that was not a preview: what cancelling goes back to */
  let settledWidth = initial.width;
  /** False after a save that failed: what is shown is then not what is stored */
  let kept = true;

  /**
   * Shows the new setting at once, then saves it.
   *
   * Robustness / pitfalls guarded against:
   * - A setting that is already in effect is not written again, unless saving it failed before.
   * - Storage that fails or drops the write: the setting still changes for this session, and a message says it will not
   *   be remembered.
   * - The other setting comes from the latest state, which other tabs keep current (the "storage" event below), and an
   *   unfinished preview is never saved with it: moving the sidebar saves the settled width.
   * - A width outside the limits, or not a number, is cleaned before it is shown or saved.
   */
  const change = (changes: Partial<SidebarPrefs>) => {
    const current = get();
    const before: SidebarPrefs = { side: current.side, width: settledWidth };
    const next: SidebarPrefs = { ...before, ...changes, width: clampSidebarWidth(changes.width ?? settledWidth) };
    settledWidth = next.width;
    set({ ...next, resizing: false });
    applyToPage(next.width, false);
    if (kept && next.side === before.side && next.width === before.width) return;
    const store = storage();
    kept = !!store && writeSidebarPrefs(store, next);
    if (!kept) {
      useToastStore.getState().showWarning('Not saved', 'This browser did not keep the sidebar the way you set it, so it may be back to the default after a reload.');
    }
  };

  /** Another tab moved or resized its sidebar: follow it, but never under a hand that is dragging the edge here */
  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('storage', (event) => {
      if (event.key !== null && event.key !== SIDEBAR_PREFS_KEY) return;
      const store = storage();
      if (!store) return;
      const next = readSidebarPrefs(store);
      settledWidth = next.width;
      kept = true;
      if (get().resizing) {
        set({ side: next.side });
        return;
      }
      set(next);
      applyToPage(next.width, false);
    });
  }

  return {
    ...initial,
    resizing: false,
    setSide: (side) => change({ side: side === 'right' ? 'right' : 'left' }),
    setWidth: (width) => change({ width }),
    previewWidth: (width) => {
      const next = clampSidebarWidth(width);
      if (get().resizing && get().width === next) return;
      set({ width: next, resizing: true });
      applyToPage(next, true);
    },
    cancelResize: () => {
      if (!get().resizing) return;
      set({ width: settledWidth, resizing: false });
      applyToPage(settledWidth, false);
    },
  };
});
