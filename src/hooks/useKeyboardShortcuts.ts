import { useEffect } from 'react';
import { useCompletionHoldStore } from '../stores/completionHoldStore.ts';
import { useTaskStore } from '../stores/taskStore.ts';
import { useToastStore } from '../stores/toastStore.ts';
import { useUiStore } from '../stores/uiStore.ts';
import { resolveHotkey, type HotkeyContext, type HotkeyId } from '../utils/hotkeys.ts';
import { computeMovedOrder, nextSelectionId, stepSelection } from '../utils/taskNavigation.ts';
import { findTaskRow, focusTaskRowSoon, getTaskSections, getVisibleTaskIds } from '../utils/taskDom.ts';
import {
  bulkComplete, bulkDelete, bulkToggleFlag, checkAllVisible, checkedIdsInOrder, extendCheckedRange, selectAndFocus, toggleCheckedCursor,
} from '../utils/bulkTasks.ts';
import { filterTasksByTag } from '../utils/tagFilter.ts';
import { sortTasks } from '../utils/taskSort.ts';
import { toggleTaskWithHold } from '../utils/completeTask.ts';

/** Window events other components listen for (the keyboard hook doesn't own those controls). */
export const QUICK_ADD_EVENT = 'app:quick-add';
export const FOCUS_SEARCH_EVENT = 'app:focus-search';
/** From the sidebar's search box (Enter, arrow down): move into the results */
export const SEARCH_RESULTS_EVENT = 'app:search-results';

/** Describes where focus is, in the terms `resolveHotkey` understands. */
function readContext(target: EventTarget | null): HotkeyContext {
  const el = target instanceof HTMLElement ? target : null;
  const isTextInput = !!el && (
    el.isContentEditable
    || el.tagName === 'TEXTAREA'
    || el.tagName === 'SELECT'
    || (el.tagName === 'INPUT' && !/^(checkbox|radio|button|submit|reset|range|color|file)$/i.test((el as HTMLInputElement).type))
  );
  let zone: HotkeyContext['zone'] = 'other';
  if (!el || el === document.body || el === document.documentElement) zone = 'body';
  else if (el.hasAttribute('data-task-id')) zone = 'task';
  else if ((el.tagName === 'BUTTON' || el.tagName === 'A') && !/^(radio|tab|menuitem|menuitemradio|menuitemcheckbox|option|slider|switch|combobox|spinbutton)$/.test(el.getAttribute('role') ?? '')) zone = 'button';
  return {
    typing: isTextInput,
    zone,
    modalOpen: !!document.querySelector('[aria-modal="true"], [role="menu"]'),
  };
}

/** The selected task, but only if it still exists and is on screen (a stale selection must do nothing). */
function getSelectedTaskId(): string | null {
  const id = useUiStore.getState().selectedTaskId;
  if (!id) return null;
  if (!useTaskStore.getState().tasks.some((task) => task.id === id)) return null;
  return findTaskRow(id) ? id : null;
}

/** The neighbouring row to move to when `id` leaves its place: from the same section first (see nextSelectionId) */
function neighbourOf(id: string): string | null {
  const sections = getTaskSections();
  return nextSelectionId(getVisibleTaskIds(), id, (rowId) => sections.get(rowId) ?? 'open');
}

/**
 * Moves the selected task one step in a manually ordered list (Alt+Up / Alt+Down).
 *
 * Robustness / pitfalls guarded against:
 * - Not in a manually ordered list (smart lists, sorted lists, reversed order): nothing is written and
 *   a message explains why, instead of silently doing nothing or changing a hidden order.
 * - First task up / last task down, tasks under "Completed", unknown ids: no write (`computeMovedOrder`).
 * - A task that was just completed stays among the open ones for a moment (completionHoldStore.ts): it counts as one of
 *   them for that long, as on screen, so a step never goes past two rows.
 * - Tasks pinned everywhere stay above those pinned in the list, and those above the others: swaps never cross
 *   such a line, so the move can't be undone by the list's own pinned-first sorting.
 * - Tag filter active: one step is past the next task on screen, not past a hidden one (which would look like nothing
 *   happened). `moveTask` leaves the hidden tasks in the order they are in.
 * - Stale state: the order is computed from the store at the moment of the key press, not from an
 *   earlier render, and the write is one synchronous `moveTask` call (no partial update).
 * - Holding the key down repeats the move, one committed step at a time; each step re-reads the store.
 */
export function moveSelectedTask(taskId: string, delta: -1 | 1): void {
  const state = useTaskStore.getState();
  const info = (message: string) => useToastStore.getState().showInfo('Can\'t move this task', message, 4000);

  if (state.currentView !== 'list' || !state.currentListId) {
    info('Open a list to put its tasks in your own order.');
    return;
  }
  const list = state.lists.find((l) => l.id === state.currentListId);
  if (!list || (list.sortMode ?? 'manual') !== 'manual' || list.sortReverse) {
    info('Set the list\'s sort order to manual to move tasks.');
    return;
  }

  const shown = filterTasksByTag(state.getTasksForCurrentView(), useUiStore.getState().tagFilter);
  const held = useCompletionHoldStore.getState().phases;
  const active = sortTasks(shown, 'manual', false).filter((task) => !task.completed || !!held[task.id]);
  const moved = computeMovedOrder(active, taskId, delta, (a, b) => a.pinned === b.pinned && a.pinnedGlobally === b.pinnedGlobally);
  if (!moved) return; // at an edge, a completed task, or across the pinned line

  state.moveTask(taskId, moved);
  focusTaskRowSoon(taskId);
}

/**
 * Runs one action for the selected task, or an app-level action. Returns true when the key press was
 * used (so the browser's own behaviour, like Space scrolling the page, is prevented).
 *
 * Robustness / pitfalls guarded against:
 * - Stale selection: the id must still exist in the store AND be on screen, otherwise the key does
 *   nothing, so a task from another view is never changed by accident.
 * - Where focus goes next: for complete and delete the neighbouring row is chosen BEFORE the change,
 *   because the row is removed or re-created in another section afterwards.
 * - Delete and complete go through the store's own actions, which already show an Undo message and
 *   guard against double undo, so Ctrl+Z reaches the same safety net.
 * - Unknown ids make the store actions show an error or do nothing; no partial state is written here.
 * - Selected tasks: when tasks are ticked, Space, S, M, P and Delete act on ALL of them through one bulk action
 *   (one Undo), not on the row the cursor happens to be on. Escape clears the ticks only when there are any, so
 *   it still reaches whatever else wants it.
 * - Moving on after a delete or completion stays in the same section ("Completed" is not entered from the last
 *   open task while an open one is left).
 */
function runHotkey(action: HotkeyId): boolean {
  const ui = useUiStore.getState();
  const store = useTaskStore.getState();

  switch (action) {
    case 'help':
      ui.setHelpOpen(true);
      return true;
    case 'search':
      window.dispatchEvent(new CustomEvent(FOCUS_SEARCH_EVENT));
      return true;
    case 'new-task':
      window.dispatchEvent(new CustomEvent(QUICK_ADD_EVENT));
      return true;
    case 'undo':
      return useToastStore.getState().undoLatest();
    case 'go-my-day':
      store.setView('my-day');
      return true;
    case 'go-important':
      store.setView('important');
      return true;
    case 'go-planned':
      store.setView('planned');
      return true;
    case 'go-tasks':
      store.setView('all');
      return true;
    case 'select-next':
    case 'select-previous': {
      const next = stepSelection(getVisibleTaskIds(), getSelectedTaskId(), action === 'select-next' ? 1 : -1);
      if (!next) return false;
      // Moving without Shift ends a range that was being extended (the ticks stay)
      ui.setChecked(ui.checkedTaskIds, null);
      selectAndFocus(next);
      return true;
    }
    case 'extend-next':
    case 'extend-previous':
      return extendCheckedRange(action === 'extend-next' ? 1 : -1);
    case 'select-all':
      return checkAllVisible();
    case 'clear-selection':
      if (ui.checkedTaskIds.length === 0) return false;
      ui.clearChecked();
      return true;
    default:
      break;
  }

  // With tasks ticked (and still on screen) these act on all of them, not on the cursor row
  if (ui.checkedTaskIds.length > 0 && checkedIdsInOrder().length > 0) {
    switch (action) {
      case 'complete': bulkComplete(); return true;
      case 'delete': bulkDelete(); return true;
      case 'important': bulkToggleFlag('important'); return true;
      case 'my-day': bulkToggleFlag('myDay'); return true;
      case 'pin': bulkToggleFlag('pinned'); return true;
      default: break;
    }
  }

  const id = getSelectedTaskId();
  if (!id) return false;

  switch (action) {
    case 'toggle-check':
      toggleCheckedCursor(id);
      return true;
    case 'complete': {
      const next = neighbourOf(id);
      toggleTaskWithHold(id);
      selectAndFocus(next);
      return true;
    }
    case 'delete': {
      const next = neighbourOf(id);
      store.deleteTask(id);
      selectAndFocus(next);
      return true;
    }
    case 'important':
    case 'pin':
    case 'my-day': {
      const next = neighbourOf(id);
      if (action === 'important') store.toggleImportant(id);
      else if (action === 'pin') store.togglePin(id);
      else store.toggleMyDay(id);
      // In Important or My Day the row may disappear (a pinned one moves to the top); otherwise it stays selected and focused
      window.requestAnimationFrame(() => window.requestAnimationFrame(() => {
        selectAndFocus(findTaskRow(id) ? id : next);
      }));
      return true;
    }
    case 'open':
      ui.openTaskDetails(id);
      return true;
    case 'due-date':
      ui.openTaskDetails(id, 'due');
      return true;
    case 'reminder':
      ui.openTaskDetails(id, 'reminder');
      return true;
    case 'move-to-list':
      ui.openTaskDetails(id, 'list');
      return true;
    case 'move-up':
      moveSelectedTask(id, -1);
      return true;
    case 'move-down':
      moveSelectedTask(id, 1);
      return true;
    default:
      return false;
  }
}

/** Listens for the keyboard map (see utils/hotkeys.ts) for the whole app. Mount once. */
export function useKeyboardShortcuts() {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return;
      const action = resolveHotkey(event, readContext(event.target));
      if (!action) return;
      if (runHotkey(action)) event.preventDefault();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);
}
