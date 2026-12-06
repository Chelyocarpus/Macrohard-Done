/**
 * When a task's reminder alerts: either a fixed date and time (`reminder`), or a number of minutes before the task's due
 * time (`remindBefore`, counted back from `dueDate` + `dueTime`). This is the ONE place that works out that time; the
 * alerts, the task cards and the details panel all ask here, so none of them can disagree.
 *
 * Plain functions over plain data (no React, no storage), so every rule can be tested with fake tasks and a fake clock.
 * The delivery code (reminders.ts, reminderEngine.ts) is untouched: it is given tasks whose `reminder` is already the
 * worked-out time (see `toReminderTasks`).
 */
import { addDays, startOfDay, subDays } from 'date-fns';
import type { Task } from '../types/index.ts';
import type { ReminderTask } from './reminders.ts';

export const MINUTES_PER_DAY = 24 * 60;
/** The longest "remind me before" (52 weeks), also the limit for typed and custom values */
export const MAX_REMIND_BEFORE_MINUTES = 52 * 7 * MINUTES_PER_DAY;

export type OffsetUnit = 'minutes' | 'hours' | 'days' | 'weeks';

/** Minutes in one of each unit, largest first (the order `splitOffset` tries them in) */
const UNIT_MINUTES: readonly [OffsetUnit, number][] = [['weeks', 7 * MINUTES_PER_DAY], ['days', MINUTES_PER_DAY], ['hours', 60], ['minutes', 1]];

export const OFFSET_UNITS: readonly OffsetUnit[] = ['minutes', 'hours', 'days', 'weeks'];

/** The choices offered as buttons: minutes before the due time, and what they are called */
export const REMIND_BEFORE_PRESETS: readonly { minutes: number; label: string }[] = [
  { minutes: 0, label: 'At the time' },
  { minutes: 5, label: '5 min before' },
  { minutes: 15, label: '15 min before' },
  { minutes: 30, label: '30 min before' },
  { minutes: 60, label: '1 hour before' },
  { minutes: MINUTES_PER_DAY, label: '1 day before' },
  { minutes: 7 * MINUTES_PER_DAY, label: '1 week before' },
];

/** A due time (minutes after midnight) as a whole number from 0 to 1439, or undefined for anything else */
export function normalizeDueTime(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value < MINUTES_PER_DAY ? value : undefined;
}

/** A "remind before" in minutes as a whole number from 0 to MAX_REMIND_BEFORE_MINUTES, or undefined for anything else */
export function normalizeRemindBefore(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= MAX_REMIND_BEFORE_MINUTES ? value : undefined;
}

/** A time of day from clock parts ("15:30" is 15, 30), or undefined when it is not a real time */
export function minutesFromClock(hour: number, minute: number): number | undefined {
  return Number.isInteger(hour) && Number.isInteger(minute) && hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59 ? hour * 60 + minute : undefined;
}

/** The local moment on `day` (any time of that day) at `dueTime`. A time that does not exist that day (the hour skipped when the clocks go forward) becomes the next one that does. */
function momentOn(day: Date, dueTime: number): Date {
  const start = startOfDay(day);
  return new Date(start.getFullYear(), start.getMonth(), start.getDate(), Math.floor(dueTime / 60), dueTime % 60);
}

/**
 * The moment a task is due: its due DAY at its due time. Null when it has no due date, no due time, or a damaged one.
 * The day is taken as a calendar day (whatever time of day the stored date holds).
 */
export function dueMoment(task: Pick<Task, 'dueDate' | 'dueTime'>): Date | null {
  const time = normalizeDueTime(task.dueTime);
  if (time === undefined || !task.dueDate) return null;
  const day = new Date(task.dueDate);
  return Number.isNaN(day.getTime()) ? null : momentOn(day, time);
}

/**
 * The moment that is `minutesBefore` before `due`. A whole number of days is counted in calendar days (on the same
 * clock time that many days earlier, also across a change of the clocks); anything else is counted in minutes.
 */
export function remindMoment(due: Date, minutesBefore: number): Date {
  return minutesBefore % MINUTES_PER_DAY === 0
    ? subDays(due, minutesBefore / MINUTES_PER_DAY)
    : new Date(due.getTime() - minutesBefore * 60_000);
}

/**
 * The time a task's reminder alerts, or undefined when it has none.
 *
 * - A "remind before" counts back from the due time. Without a due date and time it has nothing to count from, so it
 *   gives undefined (it stays set and works again as soon as a due time is set); it never falls back to a fixed
 *   reminder the task may still carry.
 * - Otherwise the fixed reminder, when it is a real date.
 */
export function effectiveReminder(task: Pick<Task, 'reminder' | 'dueDate' | 'dueTime' | 'remindBefore'>): Date | undefined {
  const before = normalizeRemindBefore(task.remindBefore);
  if (before !== undefined) {
    const due = dueMoment(task);
    return due ? remindMoment(due, before) : undefined;
  }
  if (!task.reminder) return undefined;
  const fixed = new Date(task.reminder);
  return Number.isNaN(fixed.getTime()) ? undefined : fixed;
}

/** True when the task has a reminder of either kind set (whether or not its time can be worked out right now) */
export function hasReminder(task: Pick<Task, 'reminder' | 'remindBefore'>): boolean {
  return normalizeRemindBefore(task.remindBefore) !== undefined || !!task.reminder;
}

/** The time a snoozed reminder alerts again, or undefined when the task is not snoozed (or holds a damaged date) */
export function snoozeTime(task: Pick<Task, 'snoozedUntil'>): Date | undefined {
  if (!task.snoozedUntil) return undefined;
  const time = new Date(task.snoozedUntil);
  return Number.isNaN(time.getTime()) ? undefined : time;
}

type SnoozeFields = Pick<Task, 'completed' | 'snoozedUntil' | 'reminder' | 'dueDate' | 'dueTime' | 'remindBefore'>;

/**
 * `after` (a changed copy of `before`), with its snooze dropped when the change makes it meaningless: the task was
 * completed, or its reminder time moved (a new reminder, due date or due time). Every path that changes a task passes
 * through this, so a snooze can't outlive the reminder it was for.
 *
 * Robustness / pitfalls guarded against:
 * - The details panel sends the reminder, due date and due time with every autosave, even when they did not change: the
 *   worked-out reminder TIME is compared, not the fields sent, so editing the title keeps the snooze.
 * - Completing a task drops the snooze, so reopening it later can't bring back an old alert.
 * - Nothing to drop: the same object comes back, so callers can still tell "nothing changed".
 */
export function settleSnooze<T extends SnoozeFields>(before: SnoozeFields, after: T): T {
  if (after.snoozedUntil === undefined) return after;
  const moved = effectiveReminder(before)?.getTime() !== effectiveReminder(after)?.getTime();
  return after.completed || moved ? { ...after, snoozedUntil: undefined } : after;
}

/**
 * The tasks as the delivery code wants them: each one's `reminder` is the worked-out time (a snooze, while one is set,
 * stands in for it) and `due` is the due moment, for the "due 15:00" line.
 */
/**
 * The time a task's reminder alerts: its snooze while one counts, otherwise its own reminder time. A snooze only counts
 * for a reminder that still exists and is not later than the snooze, so one left behind by a path that did not drop it
 * can never hold back a new reminder or bring back one that was removed.
 */
export function alertTime(task: Pick<Task, 'snoozedUntil' | 'reminder' | 'dueDate' | 'dueTime' | 'remindBefore'>): { time: Date | undefined; snoozed: boolean } {
  const own = effectiveReminder(task);
  const snooze = snoozeTime(task);
  return snooze && own && own.getTime() <= snooze.getTime() ? { time: snooze, snoozed: true } : { time: own, snoozed: false };
}

export function toReminderTasks(tasks: readonly Task[]): ReminderTask[] {
  return tasks.map((task) => {
    const { time, snoozed } = alertTime(task);
    return {
      id: task.id,
      title: task.title,
      completed: task.completed,
      reminder: time,
      due: dueMoment(task)?.getTime(),
      // "Changed after its time, so no alert" is for a reminder SET in the past. A snooze is always set in the future, so
      // an unrelated edit made after its time (while the app was in the background) must not swallow it.
      updatedAt: snoozed ? undefined : task.updatedAt,
    };
  });
}

/**
 * The day (midnight) of the next time the clock shows `dueTime`: today when that moment is still ahead, otherwise
 * tomorrow. "Ahead" means strictly after `now`, so at exactly 15:00 a typed 15:00 means tomorrow. Used by quick-add when a
 * time is typed without a day.
 */
export function nextOccurrenceDay(now: Date, dueTime: number): Date {
  const today = startOfDay(now);
  return momentOn(today, dueTime).getTime() > now.getTime() ? today : addDays(today, 1);
}

/** A number of minutes as the largest unit that divides it exactly: 90 is 90 minutes, 120 is 2 hours, 20160 is 2 weeks */
export function splitOffset(minutes: number): { value: number; unit: OffsetUnit } {
  for (const [unit, size] of UNIT_MINUTES) {
    if (minutes >= size && minutes % size === 0) return { value: minutes / size, unit };
  }
  return { value: minutes, unit: 'minutes' };
}

/** A typed amount and unit as minutes, or undefined when it is not a whole number from 1 up to the limit */
export function offsetFromParts(value: number, unit: OffsetUnit): number | undefined {
  const size = UNIT_MINUTES.find(([name]) => name === unit)?.[1];
  if (size === undefined || !Number.isInteger(value) || value < 1) return undefined;
  const minutes = value * size;
  return minutes <= MAX_REMIND_BEFORE_MINUTES ? minutes : undefined;
}

const UNIT_WORD: Record<OffsetUnit, [string, string]> = { minutes: ['min', 'min'], hours: ['hour', 'hours'], days: ['day', 'days'], weeks: ['week', 'weeks'] };

/** "30 min", "1 hour", "2 days" */
export function formatOffset(minutes: number): string {
  const { value, unit } = splitOffset(minutes);
  return `${value} ${UNIT_WORD[unit][value === 1 ? 0 : 1]}`;
}

/** "30 min before", or "At the time" for 0 */
export function remindBeforeLabel(minutes: number): string {
  return minutes === 0 ? 'At the time' : `${formatOffset(minutes)} before`;
}
