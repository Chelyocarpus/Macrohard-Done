import { useEffect } from 'react';
import { useTaskStore } from '../stores/taskStore.ts';
import { useToastStore } from '../stores/toastStore.ts';
import { useReminderStore } from '../stores/reminderStore.ts';
import { REMINDERS_DELIVERED_KEY } from '../utils/storage.ts';
import { createReminderEngine } from '../utils/reminderEngine.ts';
import { currentPermission, showSystemNotification } from '../utils/reminderNotify.ts';
import { nextDelay } from '../utils/reminders.ts';
import { toReminderTasks } from '../utils/reminderTime.ts';
import { openTaskFromReminder } from '../utils/openTask.ts';
import { applyReminderAction, isReminderAction, reminderButtons, type ReminderAction } from '../utils/reminderActions.ts';

/**
 * The page opened by a clicked notification names its task like this, and a pressed notification button adds what it
 * asked for and when (`&do=snooze-10&at=...`). The address is cleaned straight away.
 */
const TASK_PARAM = 'task';
const ACTION_PARAM = 'do';
const AT_PARAM = 'at';

interface AddressRequest {
  taskId: string;
  action: ReminderAction;
  at?: number;
}

/** What the address asked for when the page was opened (undefined = not looked at yet, null = nothing) */
let pendingRequest: AddressRequest | null | undefined;

/**
 * Reads `?task=` (and `do`, `at`) from the address once and removes them, so a reload or a bookmark doesn't repeat it.
 * An unknown `do` falls back to opening the task, the one thing a notification click always meant.
 */
function takeRequestFromAddress(): AddressRequest | null {
  try {
    const url = new URL(window.location.href);
    const taskId = url.searchParams.get(TASK_PARAM);
    const action = url.searchParams.get(ACTION_PARAM);
    const at = Number(url.searchParams.get(AT_PARAM));
    if (!taskId && !action) return null;
    for (const name of [TASK_PARAM, ACTION_PARAM, AT_PARAM]) url.searchParams.delete(name);
    window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash);
    if (!taskId) return null;
    return { taskId: taskId.slice(0, 200), action: isReminderAction(action) ? action : 'open', at: Number.isFinite(at) ? at : undefined };
  } catch {
    return null; // an address we can't read: nothing to do
  }
}

/**
 * Makes reminders alert. While the app is open (also in a background tab or a running installed app) it looks at the
 * tasks, on a timer that wakes up at the next reminder, and again whenever the app comes back to the front, the
 * network returns, or the tasks change. See utils/reminders.ts for what counts as due and utils/reminderEngine.ts for
 * how it is delivered.
 *
 * Robustness / pitfalls guarded against:
 * - Timers in background tabs run late or are paused: every look works from the current clock, and the wait is never
 *   longer than 30 seconds, so a late timer only means a late alert, never a lost one.
 * - Waking the tab or the device, or the app coming to the front, looks at once (the timer may have slept through
 *   the reminder).
 * - A look that is slow or fails never stacks: the next look is only planned after the last one ended, and an error
 *   is caught so the loop keeps going.
 * - Closing the app, or React running the effect twice in development: timers and listeners are removed again.
 * - A clicked notification opens its task, whether the app was open (a message from the service worker) or was closed
 *   (the address carries `?task=`), and a task that is gone says so instead of doing nothing.
 * - A notification button (snooze, done) arrives the same two ways. Its name is checked against the known actions
 *   (anything else in the address just opens the task), and it is taken out of the address before it runs, so a
 *   reload can't repeat it.
 * - An in-app reminder answers one button only: a quick second tap can't snooze it and then also complete it.
 */
export function useReminders(): void {
  useEffect(() => {
    const engine = createReminderEngine({
      now: () => Date.now(),
      getTasks: () => toReminderTasks(useTaskStore.getState().tasks), // a "remind before" is worked out into its time here
      storage: localStorage,
      ledgerKey: REMINDERS_DELIVERED_KEY,
      since: useReminderStore.getState().since,
      inFront: () => document.visibilityState === 'visible' && document.hasFocus(),
      systemAlertsOn: () => useReminderStore.getState().enabled && currentPermission() === 'granted',
      showSystem: showSystemNotification,
      showInApp: (message) => {
        const toasts = useToastStore.getState();
        let toastId: string | null = null;
        let used = false;
        toasts.addToast({
          title: message.title,
          description: message.body,
          variant: 'info',
          icon: 'alarm',
          duration: 0, // stays until it is closed: a reminder must not vanish while you look away
          buttonGroups: reminderButtons(message, (action, ids) => {
            if (used) return; // one answer per reminder: a quick second tap must not snooze it and then complete it
            used = true;
            if (toastId) useToastStore.getState().removeToast(toastId); // it has done its job
            applyReminderAction(action, ids, Date.now());
          }),
        });
        toastId = useToastStore.getState().toasts.at(-1)?.id ?? null;
      },
    });

    let timer = 0;
    let stopped = false;

    const schedule = () => {
      window.clearTimeout(timer);
      if (stopped) return;
      timer = window.setTimeout(() => { void run(); }, nextDelay(toReminderTasks(useTaskStore.getState().tasks), {}, Date.now()));
    };

    const run = async () => {
      window.clearTimeout(timer);
      try {
        await engine.tick();
      } catch (error) {
        console.error('Reminder check failed:', error);
      }
      schedule();
    };

    const onWake = () => {
      if (document.visibilityState === 'visible') {
        useReminderStore.getState().refreshPermission();
        void run();
      }
    };

    // A short wait after start-up so the page is drawn first; then reminders that came due while the app was closed alert
    const first = window.setTimeout(() => { void run(); }, 1500);
    const unsubscribe = useTaskStore.subscribe((state, previous) => {
      if (state.tasks !== previous.tasks) schedule(); // a reminder was added or moved: wake up for the new one
    });
    document.addEventListener('visibilitychange', onWake);
    window.addEventListener('focus', onWake);
    window.addEventListener('online', onWake);
    window.addEventListener('pageshow', onWake);

    // A click on a notification (or one of its buttons) while the app is open
    const onMessage = (event: MessageEvent) => {
      const data = event.data as { type?: unknown; taskId?: unknown; action?: unknown; at?: unknown } | null;
      if (!data || typeof data.taskId !== 'string') return;
      if (data.type === 'open-task') openTaskFromReminder(data.taskId);
      else if (data.type === 'reminder-action' && isReminderAction(data.action)) applyReminderAction(data.action, [data.taskId], data.at);
    };
    navigator.serviceWorker?.addEventListener('message', onMessage);

    // A click on a notification (or one of its buttons) while the app was closed. The request waits in `pendingRequest`
    // until it has really been carried out, so an effect that runs twice (React in development) or is cancelled can't
    // lose it after the address is cleaned, and taking it out before acting means it runs once.
    if (pendingRequest === undefined) pendingRequest = takeRequestFromAddress();
    let opening = 0;
    if (pendingRequest) {
      opening = window.setTimeout(() => {
        const request = pendingRequest;
        pendingRequest = null;
        if (request) applyReminderAction(request.action, [request.taskId], request.at);
      }, 600);
    }

    return () => {
      stopped = true;
      window.clearTimeout(timer);
      window.clearTimeout(first);
      window.clearTimeout(opening);
      unsubscribe();
      document.removeEventListener('visibilitychange', onWake);
      window.removeEventListener('focus', onWake);
      window.removeEventListener('online', onWake);
      window.removeEventListener('pageshow', onWake);
      navigator.serviceWorker?.removeEventListener('message', onMessage);
    };
  }, []);
}
