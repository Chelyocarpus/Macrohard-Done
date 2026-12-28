import { create } from 'zustand';
import type { WhatsNewRequest } from '../utils/whatsNew.ts';

/** A picker the task details can open straight away (D, R and Ctrl+Shift+M open these). */
export type DetailPanel = 'due' | 'reminder' | 'list';

/** What an add link or share asked for, shown to the person before anything is added */
export interface PendingAdd {
  title: string;
  notes?: string;
}

interface UiState {
  /** The task the keyboard acts on. Not saved: it only makes sense for the screen that is showing. */
  selectedTaskId: string | null;
  /** The task whose details panel is open, and which picker to show first. */
  openTask: { id: string; panel?: DetailPanel } | null;
  helpOpen: boolean;
  /** The "Profiles" dialog (add, rename, recolour, delete) */
  profilesOpen: boolean;
  /** The sign-in dialog (see components/SignInDialog.tsx). Not saved. */
  signInOpen: boolean;
  /** What the dialog shows while someone is signed in: the account, the "different account" question, or a new account's first look */
  signInView: 'account' | 'switch' | 'welcome';
  /** The "What's new" dialog: null when closed, else which releases it is about (see utils/whatsNew.ts). Not saved. */
  whatsNew: WhatsNewRequest | null;
  /** A task an add link or share asked for, waiting for the person to confirm it (see components/AddLinkConfirm.tsx). Not saved,
   *  so reloading the page forgets it and adds nothing. */
  pendingAdd: PendingAdd | null;
  /** How many permanent details panes (wide screens) are showing. Switching tasks swaps one for another, so a
   *  count (not a true/false flag) keeps the page from briefly closing and re-opening the space for it. */
  detailPaneCount: number;
  /** Height in px of the footer (Duplicate, Pin, Complete, Move, Done) of the task details when they are a bottom sheet
   *  on a phone, else 0. Messages sit above it instead of covering it. */
  bottomSheetFooterHeight: number;
  /** Height in px of what the add bar shows above itself (the chips and help while typing) plus its own second line
   *  (large text on a phone), else 0. Messages sit above it. */
  addBarTrayHeight: number;
  /** Show only tasks with this tag (a category id) in the current view; cleared when the view changes */
  tagFilter: string | null;
  /** Tasks ticked for a bulk action (Ctrl+click, Shift+click or arrow, X, Ctrl+A). Not saved. Separate from the one
   *  selected row, which is where the keyboard cursor is. While there are any, a click on a row ticks it. */
  checkedTaskIds: string[];
  /** Where a Shift+arrow range starts; null when no range is being extended */
  rangeAnchorId: string | null;
  toggleChecked: (id: string) => void;
  /** Replaces the ticked tasks. `anchorId` is where a range started (kept for the next Shift+arrow). */
  setChecked: (ids: string[], anchorId?: string | null) => void;
  clearChecked: () => void;
  /** Forgets ticked tasks that are not shown any more (another view, a filter, a deleted task) */
  retainChecked: (shownIds: readonly string[]) => void;
  selectTask: (id: string | null) => void;
  openTaskDetails: (id: string, panel?: DetailPanel) => void;
  /** Closes the panel, but only if it is still the one for `id` (a late close must not shut another task's panel). */
  closeTaskDetails: (id: string) => void;
  setHelpOpen: (open: boolean) => void;
  setProfilesOpen: (open: boolean) => void;
  setSignInOpen: (open: boolean, view?: 'account' | 'switch' | 'welcome') => void;
  openWhatsNew: (request: WhatsNewRequest) => void;
  closeWhatsNew: () => void;
  /** Shows a task from an add link or share for confirmation. While one is waiting, another link is ignored: the text on screen
   *  must not change between the person reading it and pressing Add. */
  askToAdd: (task: PendingAdd) => void;
  /** Hands over the waiting task and forgets it, once: a second call (a double click on Add) gets null */
  takePendingAdd: () => PendingAdd | null;
  /** Forgets the waiting task without adding it */
  cancelPendingAdd: () => void;
  /** Forget which task's details were open (when the view changes, so they don't pop up again later) */
  clearOpenTask: () => void;
  adjustDetailPaneCount: (delta: 1 | -1) => void;
  setBottomSheetFooterHeight: (height: number) => void;
  setAddBarTrayHeight: (height: number) => void;
  setTagFilter: (categoryId: string | null) => void;
}

/** A measured height as whole pixels; 0 for one that makes no sense */
const wholePx = (height: number): number => (Number.isFinite(height) && height > 0 ? Math.round(height) : 0);

export const useUiStore = create<UiState>()((set, get) => ({
  selectedTaskId: null,
  openTask: null,
  helpOpen: false,
  profilesOpen: false,
  signInOpen: false,
  signInView: 'account',
  whatsNew: null,
  pendingAdd: null,
  detailPaneCount: 0,
  bottomSheetFooterHeight: 0,
  addBarTrayHeight: 0,
  tagFilter: null,
  checkedTaskIds: [],
  rangeAnchorId: null,
  toggleChecked: (id) => set((state) => ({
    checkedTaskIds: state.checkedTaskIds.includes(id) ? state.checkedTaskIds.filter((other) => other !== id) : [...state.checkedTaskIds, id],
    rangeAnchorId: null,
  })),
  setChecked: (ids, anchorId = null) => set((state) => {
    const unique = Array.from(new Set(ids));
    const same = unique.length === state.checkedTaskIds.length && unique.every((id, index) => id === state.checkedTaskIds[index]);
    return same && state.rangeAnchorId === anchorId ? state : { checkedTaskIds: unique, rangeAnchorId: anchorId };
  }),
  clearChecked: () => set((state) => (state.checkedTaskIds.length === 0 && state.rangeAnchorId === null ? state : { checkedTaskIds: [], rangeAnchorId: null })),
  retainChecked: (shownIds) => set((state) => {
    if (state.checkedTaskIds.length === 0) return state;
    const shown = new Set(shownIds);
    const kept = state.checkedTaskIds.filter((id) => shown.has(id));
    return kept.length === state.checkedTaskIds.length ? state : { checkedTaskIds: kept, rangeAnchorId: kept.length > 0 ? state.rangeAnchorId : null };
  }),
  selectTask: (id) => set((state) => (state.selectedTaskId === id ? state : { selectedTaskId: id })),
  openTaskDetails: (id, panel) => set({ selectedTaskId: id, openTask: { id, panel } }),
  closeTaskDetails: (id) => set((state) => (state.openTask?.id === id ? { openTask: null } : state)),
  setHelpOpen: (open) => set({ helpOpen: open }),
  setProfilesOpen: (open) => set({ profilesOpen: open }),
  setSignInOpen: (open, view = 'account') => set((state) => (state.signInOpen === open && state.signInView === view ? state : { signInOpen: open, signInView: view })),
  openWhatsNew: (request) => set({ whatsNew: request }),
  closeWhatsNew: () => set((state) => (state.whatsNew ? { whatsNew: null } : state)),
  askToAdd: (task) => set((state) => (state.pendingAdd ? state : { pendingAdd: task })),
  takePendingAdd: () => {
    const task = get().pendingAdd;
    if (task) set({ pendingAdd: null });
    return task;
  },
  cancelPendingAdd: () => set((state) => (state.pendingAdd ? { pendingAdd: null } : state)),
  clearOpenTask: () => set((state) => (state.openTask ? { openTask: null } : state)),
  adjustDetailPaneCount: (delta) => set((state) => ({ detailPaneCount: Math.max(0, state.detailPaneCount + delta) })),
  setBottomSheetFooterHeight: (height) => set((state) => {
    const next = wholePx(height);
    return state.bottomSheetFooterHeight === next ? state : { bottomSheetFooterHeight: next };
  }),
  setAddBarTrayHeight: (height) => set((state) => {
    const next = wholePx(height);
    return state.addBarTrayHeight === next ? state : { addBarTrayHeight: next };
  }),
  setTagFilter: (categoryId) => set((state) => (state.tagFilter === categoryId ? state : { tagFilter: categoryId })),
}));
