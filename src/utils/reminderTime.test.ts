import { describe, expect, it } from 'vitest';
import type { Task } from '../types/index.ts';
import type { KeyValueStorage } from './profiles.ts';
import { createReminderEngine, type ReminderMessage } from './reminderEngine.ts';
import {
  MAX_REMIND_BEFORE_MINUTES,
  dueMoment,
  effectiveReminder,
  formatOffset,
  hasReminder,
  minutesFromClock,
  nextOccurrenceDay,
  normalizeDueTime,
  normalizeRemindBefore,
  offsetFromParts,
  remindBeforeLabel,
  remindMoment,
  splitOffset,
  toReminderTasks,
} from './reminderTime.ts';

/** A local time on 25 November 2026 plus `days` */
const at = (hour: number, minute = 0, days = 0, second = 0) => new Date(2026, 10, 25 + days, hour, minute, second);
const MIN = 60_000;

function task(over: Partial<Task> = {}): Task {
  return {
    id: 't1', title: 'Dentist', completed: false, important: false, myDay: false, pinned: false, pinnedGlobally: false,
    order: 0, createdAt: at(8), updatedAt: at(8), listId: 'all', categoryIds: [], steps: [], ...over,
  };
}

/** Due tomorrow (26 Nov) at 15:00, as the date picker stores it (noon of that day) */
const dueTomorrow3pm = { dueDate: at(12, 0, 1), dueTime: 15 * 60 };

describe('normalizeDueTime / normalizeRemindBefore / minutesFromClock', () => {
  it('keeps whole numbers in range and nothing else', () => {
    expect(normalizeDueTime(0)).toBe(0);
    expect(normalizeDueTime(1439)).toBe(1439);
    for (const bad of [1440, -1, 1.5, NaN, Infinity, '900', null, undefined, {}]) expect(normalizeDueTime(bad)).toBeUndefined();
    expect(normalizeRemindBefore(0)).toBe(0);
    expect(normalizeRemindBefore(MAX_REMIND_BEFORE_MINUTES)).toBe(MAX_REMIND_BEFORE_MINUTES);
    for (const bad of [MAX_REMIND_BEFORE_MINUTES + 1, -1, 0.5, NaN, '30', null, undefined]) expect(normalizeRemindBefore(bad)).toBeUndefined();
  });

  it('reads real clock times only', () => {
    expect(minutesFromClock(15, 30)).toBe(930);
    expect(minutesFromClock(0, 0)).toBe(0);
    expect(minutesFromClock(23, 59)).toBe(1439);
    for (const [h, m] of [[24, 0], [-1, 0], [12, 60], [12, -1], [1.5, 0], [NaN, 0]]) expect(minutesFromClock(h, m)).toBeUndefined();
  });
});

describe('dueMoment', () => {
  it('is the due DAY at the due time, whatever time of day the stored date holds', () => {
    expect(dueMoment(dueTomorrow3pm)).toEqual(at(15, 0, 1));
    expect(dueMoment({ dueDate: at(0, 0, 1), dueTime: 15 * 60 })).toEqual(at(15, 0, 1));
    expect(dueMoment({ dueDate: at(23, 59, 1), dueTime: 0 })).toEqual(at(0, 0, 1));
  });

  it('is null without a date, without a time, or with a damaged one', () => {
    expect(dueMoment({ dueTime: 900 })).toBeNull();
    expect(dueMoment({ dueDate: at(12, 0, 1) })).toBeNull();
    expect(dueMoment({ dueDate: new Date('garbage'), dueTime: 900 })).toBeNull();
    expect(dueMoment({ dueDate: at(12, 0, 1), dueTime: 1440 })).toBeNull();
  });

  it('accepts a date that was stored as text', () => {
    expect(dueMoment({ dueDate: at(12, 0, 1).toISOString() as unknown as Date, dueTime: 900 })).toEqual(at(15, 0, 1));
  });

  it('gives a real moment on the same day for every day of the year, also when the clocks change', () => {
    // 02:30 does not exist on the day the clocks go forward in some time zones: it must become the next real time that day
    for (let day = 0; day < 366; day++) {
      const moment = dueMoment({ dueDate: new Date(2026, 0, 1 + day, 12), dueTime: 150 });
      expect(moment).not.toBeNull();
      expect(Number.isNaN(moment!.getTime())).toBe(false);
      expect(moment!.getDate()).toBe(new Date(2026, 0, 1 + day).getDate());
      expect([2, 3]).toContain(moment!.getHours());
      expect(moment!.getMinutes()).toBe(30); // the minutes survive, also when the skipped hour moves the time forward
    }
  });
});

describe('remindMoment', () => {
  const due = at(15, 0, 1);

  it('counts minutes and hours back', () => {
    expect(remindMoment(due, 0)).toEqual(due);
    expect(remindMoment(due, 30)).toEqual(at(14, 30, 1));
    expect(remindMoment(due, 90)).toEqual(at(13, 30, 1));
    expect(remindMoment(due, 24 * 60 - 1).getTime()).toBe(due.getTime() - (24 * 60 - 1) * MIN);
  });

  it('counts whole days and weeks in calendar days, on the same clock time', () => {
    expect(remindMoment(due, 1440)).toEqual(at(15, 0, 0));
    expect(remindMoment(due, 7 * 1440)).toEqual(at(15, 0, -6));
    // every day of a year: the same clock time that many days earlier, also across a change of the clocks
    for (let day = 0; day < 366; day++) {
      const d = new Date(2026, 0, 1 + day, 15, 0);
      expect(remindMoment(d, 1440)).toEqual(new Date(2026, 0, day, 15, 0));
      expect(remindMoment(d, 14 * 1440)).toEqual(new Date(2026, 0, day - 13, 15, 0));
    }
  });

  it('crosses a month and a year', () => {
    expect(remindMoment(new Date(2027, 0, 1, 9, 0), 1440)).toEqual(new Date(2026, 11, 31, 9, 0));
    expect(remindMoment(new Date(2027, 0, 1, 0, 10), 30)).toEqual(new Date(2026, 11, 31, 23, 40));
  });
});

describe('effectiveReminder / hasReminder', () => {
  it('counts back from the due time for a "remind before"', () => {
    expect(effectiveReminder({ ...dueTomorrow3pm, remindBefore: 30 })).toEqual(at(14, 30, 1));
    expect(effectiveReminder({ ...dueTomorrow3pm, remindBefore: 0 })).toEqual(at(15, 0, 1));
  });

  it('is the fixed reminder when there is no "remind before"', () => {
    expect(effectiveReminder({ reminder: at(9, 0, 1) })).toEqual(at(9, 0, 1));
    expect(effectiveReminder({})).toBeUndefined();
  });

  it('prefers the "remind before" when a task somehow has both', () => {
    expect(effectiveReminder({ ...dueTomorrow3pm, remindBefore: 30, reminder: at(9, 0, 1) })).toEqual(at(14, 30, 1));
  });

  it('has no time (and never falls back to a fixed reminder) while there is no due time to count from', () => {
    expect(effectiveReminder({ remindBefore: 30, reminder: at(9, 0, 1) })).toBeUndefined();
    expect(effectiveReminder({ dueDate: at(12, 0, 1), remindBefore: 30 })).toBeUndefined();
    expect(effectiveReminder({ dueTime: 900, remindBefore: 30 })).toBeUndefined();
  });

  it('ignores a damaged "remind before" and a damaged fixed reminder', () => {
    expect(effectiveReminder({ remindBefore: -5, reminder: at(9, 0, 1) })).toEqual(at(9, 0, 1));
    expect(effectiveReminder({ reminder: new Date('garbage') })).toBeUndefined();
  });

  it('says a task has a reminder even while its "remind before" has no time', () => {
    expect(hasReminder({ remindBefore: 30 })).toBe(true);
    expect(hasReminder({ remindBefore: 0 })).toBe(true);
    expect(hasReminder({ reminder: at(9) })).toBe(true);
    expect(hasReminder({})).toBe(false);
    expect(hasReminder({ remindBefore: -1 })).toBe(false);
  });
});

describe('toReminderTasks', () => {
  it('hands the delivery code the worked-out time', () => {
    const [a, b, c] = toReminderTasks([
      task({ id: 'a', ...dueTomorrow3pm, remindBefore: 30 }),
      task({ id: 'b', reminder: at(9, 0, 1) }),
      task({ id: 'c', remindBefore: 30 }),
    ]);
    expect(a.reminder).toEqual(at(14, 30, 1));
    expect(b.reminder).toEqual(at(9, 0, 1));
    expect(c.reminder).toBeUndefined();
    expect(a).toMatchObject({ id: 'a', title: 'Dentist', completed: false });
  });
});

describe('nextOccurrenceDay: a time typed with no day', () => {
  const day = (days: number) => at(0, 0, days);
  const t3pm = 15 * 60;

  it('is today while the time is still ahead', () => {
    expect(nextOccurrenceDay(at(10, 0), t3pm)).toEqual(day(0));
    expect(nextOccurrenceDay(at(14, 59), t3pm)).toEqual(day(0));
    expect(nextOccurrenceDay(at(14, 59, 0, 59), t3pm)).toEqual(day(0));
  });

  it('is tomorrow once the time has come or gone, at exactly the time included', () => {
    expect(nextOccurrenceDay(at(15, 0, 0, 0), t3pm)).toEqual(day(1));
    expect(nextOccurrenceDay(at(15, 0, 0, 1), t3pm)).toEqual(day(1));
    expect(nextOccurrenceDay(at(16, 0), t3pm)).toEqual(day(1));
  });

  it('crosses midnight, a month and a year', () => {
    expect(nextOccurrenceDay(at(23, 59), 30)).toEqual(day(1));
    expect(nextOccurrenceDay(new Date(2026, 11, 31, 23, 59), 30)).toEqual(new Date(2027, 0, 1));
    expect(nextOccurrenceDay(new Date(2026, 10, 30, 16, 0), t3pm)).toEqual(new Date(2026, 11, 1));
  });

  it('gives a real day for every time on every day of a year, also when the clocks change', () => {
    for (let n = 0; n < 366; n++) {
      const now = new Date(2026, 0, 1 + n, 1, 0);
      for (const time of [0, 150, 180, 1439]) {
        const result = nextOccurrenceDay(now, time);
        expect(Number.isNaN(result.getTime())).toBe(false);
        const days = Math.round((result.getTime() - new Date(2026, 0, 1 + n).getTime()) / (24 * 60 * MIN));
        expect([0, 1]).toContain(days);
        // never in the past: the moment at that time on that day is after now
        expect(dueMoment({ dueDate: result, dueTime: time })!.getTime()).toBeGreaterThan(now.getTime());
      }
    }
  });
});

describe('offsets as words and parts', () => {
  it('splits into the largest unit that fits exactly', () => {
    expect(splitOffset(30)).toEqual({ value: 30, unit: 'minutes' });
    expect(splitOffset(90)).toEqual({ value: 90, unit: 'minutes' });
    expect(splitOffset(120)).toEqual({ value: 2, unit: 'hours' });
    expect(splitOffset(1440)).toEqual({ value: 1, unit: 'days' });
    expect(splitOffset(20160)).toEqual({ value: 2, unit: 'weeks' });
    expect(splitOffset(0)).toEqual({ value: 0, unit: 'minutes' });
  });

  it('writes them in plain words', () => {
    expect(formatOffset(30)).toBe('30 min');
    expect(formatOffset(60)).toBe('1 hour');
    expect(formatOffset(120)).toBe('2 hours');
    expect(formatOffset(1440)).toBe('1 day');
    expect(formatOffset(3 * 1440)).toBe('3 days');
    expect(formatOffset(10080)).toBe('1 week');
    expect(remindBeforeLabel(0)).toBe('At the time');
    expect(remindBeforeLabel(15)).toBe('15 min before');
  });

  it('builds minutes from an amount and a unit, up to 52 weeks', () => {
    expect(offsetFromParts(45, 'minutes')).toBe(45);
    expect(offsetFromParts(2, 'hours')).toBe(120);
    expect(offsetFromParts(3, 'days')).toBe(4320);
    expect(offsetFromParts(52, 'weeks')).toBe(MAX_REMIND_BEFORE_MINUTES);
    for (const [value, unit] of [[0, 'minutes'], [-1, 'hours'], [1.5, 'days'], [53, 'weeks'], [NaN, 'minutes'], [524161, 'minutes']] as const) {
      expect(offsetFromParts(value, unit)).toBeUndefined();
    }
  });
});

// ---- delivery: the alerts follow the due time --------------------------------------------------

class FakeStorage implements KeyValueStorage {
  data = new Map<string, string>();
  getItem(key: string) { return this.data.get(key) ?? null; }
  setItem(key: string, value: string) { this.data.set(key, value); }
  removeItem(key: string) { this.data.delete(key); }
}

function deliverySetup(initial: Task[], now: Date) {
  const state = { tasks: initial, now: now.getTime() };
  const shown: ReminderMessage[] = [];
  const engine = createReminderEngine({
    now: () => state.now,
    getTasks: () => toReminderTasks(state.tasks),
    storage: new FakeStorage(),
    ledgerKey: 'ledger',
    since: at(0, 0, -7).getTime(),
    inFront: () => true,
    systemAlertsOn: () => false,
    showSystem: async () => {},
    showInApp: (message) => { shown.push(message); },
  });
  return { state, shown, engine };
}

describe('a "remind before" is delivered at the right time', () => {
  const dentist = (over: Partial<Task> = {}) => task({ ...dueTomorrow3pm, remindBefore: 30, ...over });

  it('stays quiet until 30 minutes before the due time, then alerts once', async () => {
    const s = deliverySetup([dentist()], at(14, 29, 1, 59));
    expect((await s.engine.tick()).delivered).toBe(0);
    s.state.now = at(14, 30, 1).getTime();
    expect((await s.engine.tick()).delivered).toBe(1);
    expect((await s.engine.tick()).delivered).toBe(0);
    expect(s.shown).toHaveLength(1);
    expect(s.shown[0]).toMatchObject({ title: 'Dentist', taskId: 't1' });
  });

  it('alerts again, once, when the due time moves to a later time after it has alerted', async () => {
    const s = deliverySetup([dentist()], at(14, 31, 1));
    expect((await s.engine.tick()).delivered).toBe(1);
    s.state.tasks = [dentist({ dueTime: 16 * 60, updatedAt: at(14, 32, 1) })]; // now due 16:00, so the reminder is 15:30
    s.state.now = at(15, 29, 1).getTime();
    expect((await s.engine.tick()).delivered).toBe(0);
    s.state.now = at(15, 30, 1).getTime();
    expect((await s.engine.tick()).delivered).toBe(1);
    expect((await s.engine.tick()).delivered).toBe(0);
    expect(s.shown).toHaveLength(2);
  });

  it('does not alert for a finished or deleted task', async () => {
    const done = deliverySetup([dentist({ completed: true })], at(14, 31, 1));
    expect((await done.engine.tick()).delivered).toBe(0);
    const gone = deliverySetup([dentist()], at(14, 20, 1));
    gone.state.tasks = [];
    gone.state.now = at(14, 31, 1).getTime();
    expect((await gone.engine.tick()).delivered).toBe(0);
  });

  it('does not alert for a reminder set after its time had passed (the person knows)', async () => {
    // due 15:00 today, "30 min before" set at 14:45: 14:30 is already over
    const s = deliverySetup([task({ dueDate: at(12), dueTime: 15 * 60, remindBefore: 30, updatedAt: at(14, 45) })], at(14, 46));
    expect((await s.engine.tick()).delivered).toBe(0);
  });

  it('does not alert while the task has no due time to count from', async () => {
    const s = deliverySetup([task({ remindBefore: 30, dueDate: at(12, 0, 1) })], at(14, 31, 1));
    expect((await s.engine.tick()).delivered).toBe(0);
    s.state.tasks = [task({ remindBefore: 30, dueDate: at(12, 0, 1), dueTime: 15 * 60, updatedAt: at(8) })]; // a time is set again
    expect((await s.engine.tick()).delivered).toBe(1);
  });

  it('keeps delivering fixed reminders as before', async () => {
    const s = deliverySetup([task({ reminder: at(9, 0) })], at(9, 1));
    expect((await s.engine.tick()).delivered).toBe(1);
  });
});
