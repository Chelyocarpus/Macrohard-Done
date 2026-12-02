import { useEffect, useRef } from 'react';
import { useTaskStore } from '../stores/taskStore.ts';
import { useUiStore, type PendingAdd } from '../stores/uiStore.ts';
import { isAddHash, parseAddHash, type LaunchRequest } from '../utils/appLinks.ts';
import { hasPendingLaunchRequest, takeLaunchRequest } from '../utils/launchRequest.ts';
import { routeFromState, routeToHash } from '../utils/routes.ts';
import { QUICK_ADD_EVENT } from './useKeyboardShortcuts.ts';

/** A short wait after start-up so the page is drawn (and the add bar exists) before the request is carried out */
const START_DELAY_MS = 400;

/** After a screen change (the phone's page, or leaving Settings) the add bar needs a moment to be drawn */
const OPEN_BAR_DELAY_MS = 60;

export interface LaunchActions {
  /** Same as the store's addTask: true when the task was created (it shows its own "Added to ..." or error message) */
  addTask: (title: string, listId?: string, options?: { notes?: string }) => boolean;
  /** Shows the task to the person; nothing is created until they confirm (components/AddLinkConfirm.tsx) */
  askToAdd: (task: PendingAdd) => void;
  /** Shows the add bar with the cursor in it */
  openAddBar: () => void;
}

/**
 * Carries out what an add link or a share asked for. A task goes to the default "Tasks" list, as it would from the Tasks
 * view, whatever place was open: the person did not choose a place, so it must not depend on where the app was last left.
 * Returns true when something was done (a task created or shown for confirmation, or the add bar opened).
 *
 * Robustness / pitfalls guarded against:
 * - An add link can be opened by any web page, message or QR code that knows the app's address, so it creates nothing:
 *   it shows the task and waits for the person (`askToAdd`). A share is something the person chose to do in the share
 *   sheet, so it adds at once. The request says which it is (`source`), so a link can't pass itself off as a share.
 * - A task is created at most once per request: the caller hands over each request once (`takeLaunchRequest`), and this
 *   function does one `addTask` (or one `askToAdd`) and never retries. A failure is shown by the store (an error message)
 *   and is not repeated.
 * - The task is created by the store's own `addTask`, which checks the title and writes the task in one step, so there is
 *   no half-written task. The result it returns is passed on as it is.
 * - The title and notes were already shortened to what a task allows (utils/appLinks.ts), so the store has no reason to
 *   refuse a request that parsed.
 */
export function performLaunchRequest(request: LaunchRequest, actions: LaunchActions): boolean {
  if (request.kind === 'new-task') {
    actions.openAddBar();
    return true;
  }
  if (request.source === 'link') {
    actions.askToAdd(request.notes ? { title: request.title, notes: request.notes } : { title: request.title });
    return true;
  }
  return actions.addTask(request.title, 'all', request.notes ? { notes: request.notes } : {});
}

/**
 * Opens the app's doors for other apps: an add link (`#/add?title=...`, which asks the person before adding) opened while
 * the app is running, and what was asked when the page was opened (a share, or a link opened in a new tab or window,
 * read by `captureLaunchRequest`).
 * See utils/appLinks.ts for the address forms.
 *
 * Robustness / pitfalls guarded against:
 * - React runs effects twice in development, and a cleanup can cancel the start-up timer: the request waits in
 *   `utils/launchRequest.ts` until it has really been carried out, so it is neither lost nor done twice.
 * - An add link followed while the app is open is taken out of the address at once and the address is put back to the
 *   place you are in, so Back, reload and the address bar never show or repeat it. `popstate` and `hashchange` both fire
 *   for such a link; the second finds nothing left to do.
 * - The router leaves add links alone (see hooks/useRouteSync.ts), so it can't turn one into "stay where you are" before
 *   this hook has read it.
 * - On a phone the add bar lives on the page, not on the Lists screen: the page is shown first. Settings has no add bar
 *   either: the app moves to My Day first, so "New task" never ends in a cursor that is nowhere.
 */
export function useAppLinks({ isMobile, phoneShowsLists, setPhoneShowsLists }: {
  isMobile: boolean;
  phoneShowsLists: boolean;
  setPhoneShowsLists: (show: boolean) => void;
}): void {
  const latest = useRef({ isMobile, phoneShowsLists, setPhoneShowsLists });
  useEffect(() => {
    latest.current = { isMobile, phoneShowsLists, setPhoneShowsLists };
  });

  useEffect(() => {
    let opening = 0;
    const run = (request: LaunchRequest) => {
      performLaunchRequest(request, {
        addTask: (title, listId, options) => useTaskStore.getState().addTask(title, listId, options),
        askToAdd: (task) => useUiStore.getState().askToAdd(task),
        openAddBar: () => {
          latest.current.setPhoneShowsLists(false);
          // Settings has no add bar: go to My Day first, as the "1" key would
          const store = useTaskStore.getState();
          if (store.currentView === 'settings') store.setView('my-day');
          // The phone's page is hidden until it is shown, and the add bar is drawn with the new place: wait for both
          // before asking for the cursor
          window.clearTimeout(opening);
          opening = window.setTimeout(() => window.dispatchEvent(new CustomEvent(QUICK_ADD_EVENT)), OPEN_BAR_DELAY_MS);
        },
      });
    };

    // What the address asked when the page was opened
    let startTimer = 0;
    if (hasPendingLaunchRequest()) {
      startTimer = window.setTimeout(() => {
        const request = takeLaunchRequest();
        if (request) run(request);
      }, START_DELAY_MS);
    }

    // An add link followed while the app is open
    const onAddress = () => {
      if (!isAddHash(window.location.hash)) return;
      const request = parseAddHash(window.location.hash);
      const { isMobile: mobile, phoneShowsLists: onLists } = latest.current;
      const hash = mobile && onLists ? '' : routeToHash(routeFromState(useTaskStore.getState()));
      window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search + hash);
      if (request) run(request);
    };
    window.addEventListener('popstate', onAddress);
    window.addEventListener('hashchange', onAddress);

    return () => {
      window.clearTimeout(startTimer);
      window.clearTimeout(opening);
      window.removeEventListener('popstate', onAddress);
      window.removeEventListener('hashchange', onAddress);
    };
  }, []);
}
