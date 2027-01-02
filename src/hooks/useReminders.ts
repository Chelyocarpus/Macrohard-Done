import { useEffect } from 'react';
import { useTaskStore } from '../stores/taskStore.ts';
import { useToastStore } from '../stores/toastStore.ts';
import { useReminderStore } from '../stores/reminderStore.ts';
import { useProfileStore } from '../stores/profileStore.ts';
import { ACTIVE_PROFILE_ID, REMINDERS_DELIVERED_KEY } from '../utils/storage.ts';
import { forgetShown, noteShown, readShown } from '../utils/pushShown.ts';
import { withTimeout } from '../sync/withTimeout.ts';
import { createReminderEngine } from '../utils/reminderEngine.ts';
import { currentPermission, showSystemNotification } from '../utils/reminderNotify.ts';
import { nextDelay } from '../utils/reminders.ts';
import { toReminderTasks } from '../utils/reminderTime.ts';
import { openTaskFromReminder } from '../utils/openTask.ts';
import { REQUEST_PARAMS, applyAddressRequest, applyReminderAction, isReminderAction, parseReminderRequest, reminderButtons, type ReminderRequest } from '../utils/reminderActions.ts';

/** What the address asked for when the page was opened (undefined = not looked at yet, null = nothing) */
let pendingRequest: ReminderRequest | null | undefined;
/** Another profile is being opened for a request, which waits in the address */
let openingProfile = false;
/** Reading the notes of shown reminders never holds up a look longer than this */
const NOTES_WAIT_MS = 2_000;

/**
 * A pushed reminder can be for a task in another profile. Puts the request in the address and opens that profile: switching reloads
 * the page and keeps the address, so the request is carried out there. 'here': the task is in this profile (or none was named).
 * 'busy': profiles are being changed right now, so the request was not taken. A promise: the profile is being opened, and it says whether
 * that worked.
 *
 * Robustness / pitfalls guarded against:
 * - A profile that is not on this device: not switched to. The request goes on here and says that the task is gone.
 * - Switching for ever: after the reload the named profile is the open one, so this returns 'here'.
 * - A second click while the first is being carried out: 'busy', so it does not take the first one's place in the address.
 * - The switch fails, in whatever way: the reason is shown, the address is cleaned so a reload does not try again, and the next click works.
 *   The promise says so too, so a button press is not confirmed and the service worker tries it in a new window.
 */
function openInItsProfile(request: ReminderRequest): 'here' | 'busy' | Promise<boolean> {
  const { profileId } = request;
  const store = useProfileStore.getState();
  if (!profileId || profileId === ACTIVE_PROFILE_ID || !store.profiles.some((profile) => profile.id === profileId)) return 'here';
  if (openingProfile || store.busy) return 'busy';
  openingProfile = true;
  /** Replaces the request in the address as it is now (the person may have gone to another list meanwhile) */
  const setAddress = (values: Record<string, string>) => {
    const url = new URL(window.location.href);
    for (const name of REQUEST_PARAMS) url.searchParams.delete(name);
    for (const [name, value] of Object.entries(values)) url.searchParams.set(name, value);
    window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash);
  };
  setAddress({
    task: request.taskId, do: request.action, profile: profileId,
    ...(request.at !== undefined ? { at: String(request.at) } : {}), ...(request.time !== undefined ? { for: String(request.time) } : {}),
  });
  const failed = (reason: string) => {
    openingProfile = false;
    setAddress({});
    useToastStore.getState().showError('Could not open the task', reason);
    return false;
  };
  // No reason: the page reloads now
  return store.switchTo(profileId).then((reason) => (reason ? failed(reason) : true), () => failed('The profile could not be opened. Please try again.'));
}

/**
 * Reads what a clicked notification put in the address (`?task=`, and for one of its buttons `&do=...&at=...`) once,
 * and removes it straight away, so a reload or a bookmark doesn't repeat it. See parseReminderRequest for the checks.
 */
function takeRequestFromAddress(): ReminderRequest | null {
  try {
    const url = new URL(window.location.href);
    if (!REQUEST_PARAMS.some((name) => url.searchParams.has(name))) return null;
    const request = parseReminderRequest(url.searchParams);
    if (request && openInItsProfile(request) !== 'here') return null;
    for (const name of REQUEST_PARAMS) url.searchParams.delete(name);
    window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash);
    return request;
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
      showSystem: async (message) => {
        await showSystemNotification(message);
        void noteShown(ACTIVE_PROFILE_ID, message.times ?? {});
      },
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
            applyReminderAction(action, ids, Date.now(), message.times);
          }),
        });
        toastId = useToastStore.getState().toasts.at(-1)?.id ?? null;
        for (const [taskId, time] of Object.entries(message.times ?? {})) shownHere.add(`${taskId}:${time}`);
        void noteShown(ACTIVE_PROFILE_ID, message.times ?? {});
      },
    });

    /** The reminders this window has shown in front of the person */
    const shownHere = new Set<string>();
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
        // What push notifications showed must be known before each look, or it would alert again: while the app was closed, or for a
        // task that has only now arrived from another device
        const shown = await withTimeout(readShown(ACTIVE_PROFILE_ID), NOTES_WAIT_MS).catch(() => []);
        if (stopped) return;
        void forgetShown(engine.acknowledge(shown), Date.now());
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

    // A click on a notification (or one of its buttons) while the app is open. A button press is answered on the port
    // the service worker sent, so it knows the app took it (otherwise it opens the app with the press in the address).
    const onMessage = (event: MessageEvent) => {
      const data = event.data as { type?: unknown; taskId?: unknown; action?: unknown; at?: unknown; time?: unknown; profileId?: unknown } | null;
      if (!data || typeof data.taskId !== 'string') return;
      const time = typeof data.time === 'number' ? data.time : undefined;
      const profileId = typeof data.profileId === 'string' ? data.profileId : undefined;
      if (data.type === 'push-shown') {
        // The service worker has just shown a pushed reminder. In front of the person the app shows its own message instead, and says so
        // only when this very window has shown it. In every other case the notification stays: this window is in the background, another
        // profile is open, another window was first, or the task has not reached this device. The worker then leaves a note, which is
        // read before the next look.
        const { taskId } = data;
        const port = event.ports[0];
        const answer = () => port?.postMessage(shownHere.has(`${taskId}:${time}`) ? 'in-app' : 'not-shown');
        const finished = useTaskStore.getState().tasks.some((task) => task.id === taskId && task.completed);
        const inFront = document.visibilityState === 'visible' && document.hasFocus();
        if (time === undefined || profileId !== ACTIVE_PROFILE_ID) port?.postMessage('not-shown');
        else if (finished) port?.postMessage('in-app'); // done a moment ago: nothing to alert about
        else if (inFront) void run().then(answer);
        else answer();
        return;
      }
      const action = data.type === 'reminder-action' && isReminderAction(data.action) ? data.action : 'open';
      if (data.type !== 'open-task' && data.type !== 'reminder-action') return;
      const place = openInItsProfile({ taskId: data.taskId, action, profileId, time, ...(typeof data.at === 'number' ? { at: data.at } : {}) });
      if (typeof place !== 'string') void place.then((opened) => event.ports[0]?.postMessage(opened ? 'applied' : false)); // the page reloads only after this
      // Without an answer the service worker opens a button press in a window of its own; a plain click has no such second way
      if (place === 'busy' && data.type === 'open-task') useToastStore.getState().showInfo('Could not open the task yet', 'Another profile is being opened. Open the task from there in a moment.');
      if (place !== 'here') return;
      if (data.type === 'open-task') openTaskFromReminder(data.taskId);
      else if (data.type === 'reminder-action' && isReminderAction(data.action)) {
        applyReminderAction(data.action, [data.taskId], data.at, typeof data.time === 'number' ? { [data.taskId]: data.time } : undefined);
        event.ports[0]?.postMessage('applied');
      }
    };
    navigator.serviceWorker?.addEventListener('message', onMessage);

    // A click on a notification (or one of its buttons) while the app was closed. The request waits in `pendingRequest`
    // until it has really been carried out, so an effect that runs twice (React in development) or is cancelled can't
    // lose it after the address is cleaned, and taking it out before acting means it runs once. Only Open waits (for the
    // first view to be drawn); a snooze or the Done question runs at once, so a reload right after start can't lose it.
    if (pendingRequest === undefined) pendingRequest = takeRequestFromAddress();
    let opening = 0;
    const request = pendingRequest;
    if (request) {
      const run = () => {
        if (pendingRequest !== request) return;
        pendingRequest = null;
        applyAddressRequest(request);
      };
      if (request.action === 'open') opening = window.setTimeout(run, 600);
      else run();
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
