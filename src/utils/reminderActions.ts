/**
 * The buttons on a reminder: snooze it (10 minutes, 1 hour, tomorrow morning), mark the task done, or open it.
 * The same actions come from the in-app message and from a system notification's buttons (through the service worker,
 * see public/sw.js), so both end up here.
 */
import { addDays, isSameDay, startOfDay } from 'date-fns';
import { useTaskStore } from '../stores/taskStore.ts';
import { useToastStore } from '../stores/toastStore.ts';
import { formatClock, formatTime } from './dateUtils.ts';
import { toggleTaskWithHold } from './completeTask.ts';
import { openTaskFromReminder } from './openTask.ts';
import { isProfileId } from './profiles.ts';
import type { ReminderMessage } from './reminderEngine.ts';
import type { ToastButtonGroup } from '../types/index.ts';

/** What a reminder's button asks for. These exact words also travel in service worker messages and in the address. */
export type ReminderAction = 'snooze-10' | 'snooze-60' | 'snooze-tomorrow' | 'done' | 'open';
export type SnoozeAction = Extract<ReminderAction, `snooze-${string}`>;

export const REMINDER_ACTIONS: readonly ReminderAction[] = ['snooze-10', 'snooze-60', 'snooze-tomorrow', 'done', 'open'];
export const SNOOZE_ACTIONS: readonly SnoozeAction[] = ['snooze-10', 'snooze-60', 'snooze-tomorrow'];

/** "Tomorrow" means this hour of the next day */
export const TOMORROW_HOUR = 9;

/** A click older than this (a notification answered much later, a page that was slow to open) counts from now instead */
const MAX_CLICK_AGE_MS = 5 * 60 * 1000;

export function isReminderAction(value: unknown): value is ReminderAction {
  return typeof value === 'string' && (REMINDER_ACTIONS as readonly string[]).includes(value);
}

export function isSnoozeAction(value: ReminderAction): value is SnoozeAction {
  return (SNOOZE_ACTIONS as readonly string[]).includes(value);
}

/**
 * When a snooze ends, counted from `from` (the moment the button was pressed). "Tomorrow" is the next calendar day at
 * TOMORROW_HOUR local time, also across a change of the clocks and also just after midnight (then it is the day after).
 */
export function snoozeEnd(action: SnoozeAction, from: Date): Date {
  switch (action) {
    case 'snooze-10': return new Date(from.getTime() + 10 * 60_000);
    case 'snooze-60': return new Date(from.getTime() + 60 * 60_000);
    case 'snooze-tomorrow': {
      const day = addDays(startOfDay(from), 1);
      return new Date(day.getFullYear(), day.getMonth(), day.getDate(), TOMORROW_HOUR, 0);
    }
  }
}

/** The button text and the name a screen reader says for it */
export function snoozeLabel(action: SnoozeAction, all = false): { label: string; ariaLabel: string } {
  const what = all ? 'Snooze all' : 'Snooze';
  switch (action) {
    case 'snooze-10': return { label: '10 min', ariaLabel: `${what} 10 minutes` };
    case 'snooze-60': return { label: '1 hour', ariaLabel: `${what} 1 hour` };
    case 'snooze-tomorrow': {
      const time = formatClock(TOMORROW_HOUR, 0);
      return { label: `Tomorrow ${time}`, ariaLabel: `${what} until tomorrow ${time}` };
    }
  }
}

/** "15:10", or "tomorrow 09:00" when it is not today */
export function untilWords(until: Date, now: Date): string {
  if (isSameDay(until, now)) return formatTime(until);
  if (isSameDay(until, addDays(now, 1))) return `tomorrow ${formatTime(until)}`;
  return formatTime(until);
}

/**
 * The moment a button counts from: the time it was pressed when that is known and recent (a click that reaches the app
 * a moment later still gives the same time, so the same click applied twice gives the same snooze), otherwise now.
 */
export function clickTime(at: unknown, now: number): number {
  return typeof at === 'number' && Number.isFinite(at) && at <= now && now - at <= MAX_CLICK_AGE_MS ? at : now;
}

/** What a clicked notification asks the app to do, read from the address it opened */
export interface ReminderRequest {
  taskId: string;
  action: ReminderAction;
  /** When the button was pressed (ms), when the address says so */
  at?: number;
  /** The reminder time (ms) the notification was for, when the address says so */
  time?: number;
  /** The profile the task is in, when the address says so (a pushed reminder can be from any profile) */
  profileId?: string;
}

/**
 * The address parts a clicked notification uses (public/sw.js writes them): the task, the button, the click time and
 * the reminder time it was for, and the profile the task is in
 */
export const REQUEST_PARAMS = ['task', 'do', 'at', 'for', 'profile'] as const;

const digits = (value: string | null): number | undefined => (value !== null && /^\d{1,16}$/.test(value) ? Number(value) : undefined);

/**
 * Reads a clicked notification's request from an address, or null when it names no task. The address can come from
 * anywhere (a link someone sends, a bookmark), so every part is checked:
 * - The task id is cut to 200 characters; an id that matches no task is reported by the action as gone.
 * - An unknown or missing `do` means "open the task", the one thing a notification click always meant.
 * - `at` and `for` count only as plain digits; anything else is ignored. clickTime() still refuses an `at` in the
 *   future or more than a few minutes old, so a crafted time can't push a snooze far away.
 * - Done from an address is never carried out on its own: see applyAddressRequest.
 */
export function parseReminderRequest(params: URLSearchParams): ReminderRequest | null {
  const taskId = params.get('task');
  if (!taskId) return null;
  const action = params.get('do');
  const at = digits(params.get('at'));
  const time = digits(params.get('for'));
  const profileId = params.get('profile');
  return {
    taskId: taskId.slice(0, 200),
    action: isReminderAction(action) ? action : 'open',
    ...(at !== undefined ? { at } : {}),
    ...(time !== undefined ? { time } : {}),
    ...(isProfileId(profileId) ? { profileId } : {}),
  };
}

/**
 * Carries out a request that arrived in the address (a notification button pressed while the app was closed).
 *
 * Robustness / pitfalls guarded against:
 * - A link anyone can type or send: Done is not carried out from the address, it is asked first ("Mark as done?" with
 *   a Done button), so opening a crafted link can't complete a task. Snooze only delays an alert the person already
 *   got, and Open only shows the task, so those run straight away.
 * - The task is gone: the usual "not here any more" message, from applyReminderAction.
 */
export function applyAddressRequest(request: ReminderRequest): ActionOutcome {
  const times = request.time !== undefined ? { [request.taskId]: request.time } : undefined;
  if (request.action !== 'done') return applyReminderAction(request.action, [request.taskId], request.at, times);

  const task = useTaskStore.getState().tasks.find((item) => item.id === request.taskId);
  if (!task || task.completed) return applyReminderAction('done', [request.taskId]); // says it is gone or already done
  const toasts = useToastStore.getState();
  let toastId: string | null = null;
  toasts.addToast({
    title: 'Mark as done?',
    description: `"${task.title.trim() || 'Untitled task'}"`,
    variant: 'info',
    icon: 'alarm',
    duration: 0,
    action: {
      label: 'Done',
      onClick: () => {
        if (toastId) useToastStore.getState().removeToast(toastId);
        applyReminderAction('done', [request.taskId]);
      },
    },
  });
  toastId = useToastStore.getState().toasts.at(-1)?.id ?? null;
  return { kind: 'asked' };
}

export type ActionOutcome =
  | { kind: 'snoozed'; until: Date; snoozed: number; alreadyDone: number; missing: number; changed: number }
  | { kind: 'done' }
  | { kind: 'already-done' }
  | { kind: 'opened' }
  | { kind: 'asked' }
  | { kind: 'missing' }
  | { kind: 'nothing' };

const plural = (count: number) => `${count} reminder${count === 1 ? '' : 's'}`;

/**
 * Carries out one reminder button for these tasks and tells the person what happened.
 *
 * Robustness / pitfalls guarded against:
 * - The task was completed since the reminder came: Done does nothing (it must never reopen it, so the task is
 *   completed, not toggled) and a snooze is not set; the message says it is already done.
 * - The task was deleted (or belongs to another profile): nothing changes and the message says it is gone.
 * - The reminder was removed or moved since it came: it is not snoozed, and the message says so.
 * - The same click applied twice (two tabs, a repeated message): a snooze counts from the click time, so both give the
 *   same end and the store writes it once; Done finds the task already completed the second time.
 * - Done and Open act on one task only; a summary passes several ids and only its snooze buttons are offered, so a
 *   stray Done can't complete a whole group.
 * - A snooze that could not be set (a time not in the future) is reported, not claimed.
 * - `times` (the reminder time each message was for) makes a late tap on a reminder that was changed meanwhile, even
 *   to another past time, report "Reminder changed" instead of snoozing the new one.
 */
export function applyReminderAction(action: ReminderAction, taskIds: readonly string[], at?: unknown, times?: Readonly<Record<string, unknown>>): ActionOutcome {
  const ids = Array.from(new Set(taskIds.filter((id) => typeof id === 'string' && id !== '')));
  const toasts = useToastStore.getState();
  if (ids.length === 0) return { kind: 'nothing' };

  if (isSnoozeAction(action)) {
    const now = Date.now();
    const until = snoozeEnd(action, new Date(clickTime(at, now)));
    const result = useTaskStore.getState().snoozeTasks(ids, until, times);
    const when = untilWords(until, new Date(now));
    if (result.snoozed > 0) {
      const skipped = result.alreadyDone + result.missing + result.changed;
      if (ids.length === 1) {
        const title = useTaskStore.getState().tasks.find((task) => task.id === ids[0])?.title.trim() || 'Untitled task';
        toasts.showSuccess(`Snoozed until ${when}`, `"${title}" will remind you again then.`);
      } else {
        toasts.showSuccess(
          `${plural(result.snoozed)} snoozed until ${when}`,
          skipped > 0 ? `${skipped} ${skipped === 1 ? 'was' : 'were'} already done, deleted or changed.` : undefined,
        );
      }
    } else if (result.alreadyDone > 0) {
      toasts.showInfo('Already done', ids.length === 1 ? 'This task is completed, so there is nothing to snooze.' : 'These tasks are completed or deleted, so there is nothing to snooze.');
    } else if (result.changed > 0) {
      toasts.showInfo('Reminder changed', ids.length === 1 ? 'Its reminder was changed or removed, so there is nothing to snooze.' : 'Their reminders were changed or removed, so there is nothing to snooze.');
    } else if (result.missing > 0) {
      toasts.showInfo('That task is not here any more', 'It may have been deleted or belong to another profile.');
    } else {
      toasts.showError('Could not snooze', 'Please try again.');
    }
    return { kind: 'snoozed', until, ...result };
  }

  const taskId = ids[0];
  if (action === 'open') return openTaskFromReminder(taskId) ? { kind: 'opened' } : { kind: 'missing' };

  // Done
  const task = useTaskStore.getState().tasks.find((item) => item.id === taskId);
  if (!task) {
    toasts.showInfo('That task is not here any more', 'It may have been deleted or belong to another profile.');
    return { kind: 'missing' };
  }
  if (task.completed) {
    toasts.showInfo('Already done', `"${task.title.trim() || 'Untitled task'}" is already completed.`);
    return { kind: 'already-done' };
  }
  toggleTaskWithHold(taskId); // completes it (with Undo), and a repeating task gets its next date, as a tick in the list does
  return { kind: 'done' };
}

/**
 * The buttons of a reminder's in-app message: the snooze choices, then Done and Open. A summary of several reminders
 * only gets the snooze choices, for all of them.
 */
export function reminderButtons(message: ReminderMessage, run: (action: ReminderAction, taskIds: string[]) => void): ToastButtonGroup[] {
  const ids = message.taskId ? [message.taskId] : (message.taskIds ?? []);
  if (ids.length === 0) return [];
  const all = !message.taskId;
  const groups: ToastButtonGroup[] = [{
    label: all ? 'Snooze all' : 'Snooze',
    style: 'choice',
    buttons: SNOOZE_ACTIONS.map((action) => ({ ...snoozeLabel(action, all), onClick: () => run(action, ids) })),
  }];
  if (!all) {
    groups.push({
      label: 'Task',
      buttons: [
        { label: 'Done', ariaLabel: 'Mark as done', primary: true, onClick: () => run('done', ids) },
        { label: 'Open', ariaLabel: 'Open task', onClick: () => run('open', ids) },
      ],
    });
  }
  return groups;
}
