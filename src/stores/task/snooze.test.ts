import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { toReminderTasks } from '../../utils/reminderTime.ts';
import { dueReminders } from '../../utils/reminders.ts';

// The store reads localStorage when it loads, so every test builds a fresh store on top of a fake one.
async function freshStore(data = new Map<string, string>()) {
  vi.resetModules();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => (data.has(key) ? data.get(key)! : null),
    setItem: (key: string, value: string) => { data.set(key, value); },
    removeItem: (key: string) => { data.delete(key); },
    clear: () => data.clear(),
    key: () => null,
    length: 0,
  });
  const { useTaskStore } = await import('../taskStore.ts');
  const { useToastStore } = await import('../toastStore.ts');
  const actions = await import('../../utils/reminderActions.ts');
  const { formatClock } = await import('../../utils/dateUtils.ts');
  await vi.advanceTimersByTimeAsync(1000);
  return { store: useTaskStore, toasts: useToastStore, actions, formatClock, data };
}

// Wednesday 25 November 2026, 10:00
const NOW = new Date(2026, 10, 25, 10, 0, 0);
const MIN = 60_000;
const day = (days: number, hour = 12) => new Date(2026, 10, 25 + days, hour, 0); // as the date picker stores a day: noon

describe('snoozing reminders', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

  async function setup() {
    const { store, toasts, actions, formatClock } = await freshStore();
    const s = () => store.getState();
    const add = (options: Parameters<ReturnType<typeof s>['addTask']>[2], title = 'Ship invoice') => {
      expect(s().addTask(title, 'all', options)).toBe(true);
      return s().tasks.find((t) => t.title === title)!;
    };
    const get = (id: string) => s().tasks.find((t) => t.id === id);
    const lastToast = () => toasts.getState().toasts.at(-1);
    // Times as the app writes them (12- or 24-hour, whatever the setting is)
    const clock = (hour: number, minute = 0) => formatClock(hour, minute);
    return { s, add, get, actions, lastToast, clock };
  }

  describe('snoozeTasks', () => {
    it('sets the snooze, leaves the reminder the person set alone, and the reminder alerts at the snoozed time', async () => {
      const { s, add, get } = await setup();
      const t = add({ reminder: new Date(NOW.getTime() - MIN) });
      const until = new Date(NOW.getTime() + 10 * MIN);
      expect(s().snoozeTasks([t.id], until)).toEqual({ snoozed: 1, alreadyDone: 0, missing: 0, changed: 0 });
      expect(get(t.id)!.snoozedUntil).toEqual(until);
      expect(get(t.id)!.reminder).toEqual(t.reminder);
      expect(toReminderTasks(s().tasks)[0].reminder).toEqual(until);
    });

    it('is still there after the app is reloaded', async () => {
      const first = await freshStore();
      first.store.getState().addTask('Ship invoice', 'all', { reminder: day(0, 9) });
      const id = first.store.getState().tasks[0].id;
      const until = new Date(NOW.getTime() + 10 * MIN);
      first.store.getState().snoozeTasks([id], until);
      await vi.advanceTimersByTimeAsync(2000); // let a delayed save run

      const again = await freshStore(first.data);
      expect(again.store.getState().tasks.find((t) => t.id === id)!.snoozedUntil).toEqual(until);
    });

    it('keeps a "remind before" as it is', async () => {
      const { s, add, get } = await setup();
      const t = add({ dueDate: day(0), dueTime: 15 * 60, remindBefore: 30 });
      s().snoozeTasks([t.id], new Date(NOW.getTime() + 60 * MIN));
      expect(get(t.id)).toMatchObject({ remindBefore: 30, dueTime: 900 });
    });

    it('changes nothing for a time that is not real or not in the future', async () => {
      const { s, add, get } = await setup();
      const t = add({ reminder: day(0, 9) });
      for (const until of [new Date(NaN), NOW, new Date(NOW.getTime() - MIN)]) {
        expect(s().snoozeTasks([t.id], until).snoozed).toBe(0);
      }
      expect(get(t.id)!.snoozedUntil).toBeUndefined();
    });

    it('applied twice with the same time gives the same result and is written once', async () => {
      const { s, add, get } = await setup();
      const t = add({ reminder: day(0, 9) });
      const until = new Date(NOW.getTime() + 10 * MIN);
      s().snoozeTasks([t.id], until);
      const first = get(t.id)!;
      vi.setSystemTime(NOW.getTime() + 2000);
      expect(s().snoozeTasks([t.id, t.id], until)).toEqual({ snoozed: 1, alreadyDone: 0, missing: 0, changed: 0 });
      expect(get(t.id)).toBe(first); // the same object: not written again, "last changed" kept
    });

    it('leaves a task alone whose reminder was removed or moved later since it came (a late tap)', async () => {
      const { s, add, get } = await setup();
      const removed = add({ reminder: day(0, 9) }, 'Removed');
      const moved = add({ reminder: day(0, 9) }, 'Moved');
      const kept = add({ reminder: day(0, 9) }, 'Kept');
      s().updateTask(removed.id, { reminder: undefined });
      s().updateTask(moved.id, { reminder: day(0, 18) });
      const until = new Date(NOW.getTime() + 10 * MIN);
      expect(s().snoozeTasks([removed.id, moved.id, kept.id], until)).toEqual({ snoozed: 1, alreadyDone: 0, missing: 0, changed: 2 });
      expect(get(removed.id)!.snoozedUntil).toBeUndefined();
      expect(get(moved.id)!.snoozedUntil).toBeUndefined();
      // The moved one still alerts at its new time, not held back by a snooze
      expect(toReminderTasks(s().tasks).find((t) => t.id === moved.id)!.reminder).toEqual(day(0, 18));
    });

    it('a snooze left behind never holds back a later reminder or brings back a removed one', async () => {
      const { add } = await setup();
      const t = add({ reminder: day(0, 9) });
      const snooze = new Date(NOW.getTime() + 10 * MIN);
      const [later] = toReminderTasks([{ ...t, reminder: day(0, 18), snoozedUntil: snooze }]);
      expect(later.reminder).toEqual(day(0, 18));
      const [removed] = toReminderTasks([{ ...t, reminder: undefined, snoozedUntil: snooze }]);
      expect(removed.reminder).toBeUndefined();
      const [current] = toReminderTasks([{ ...t, snoozedUntil: snooze }]);
      expect(current.reminder).toEqual(snooze);
    });

    it('with the reminder time a message was for, leaves a reminder changed to another past time alone', async () => {
      const { s, add, get } = await setup();
      const shown = add({ reminder: day(0, 9) });
      s().updateTask(shown.id, { reminder: day(0, 8) }); // edited to another time that has also passed
      const until = new Date(NOW.getTime() + 10 * MIN);
      expect(s().snoozeTasks([shown.id], until, { [shown.id]: day(0, 9).getTime() })).toMatchObject({ snoozed: 0, changed: 1 });
      expect(get(shown.id)!.snoozedUntil).toBeUndefined();
      // The one shown is still there: snoozed as usual
      const same = add({ reminder: day(0, 9) }, 'Same');
      expect(s().snoozeTasks([same.id], until, { [same.id]: day(0, 9).getTime() })).toMatchObject({ snoozed: 1 });
      // A snoozed reminder shown again (at its snooze time) can be snoozed again
      vi.setSystemTime(until.getTime() + MIN);
      const again = new Date(until.getTime() + 11 * MIN);
      expect(s().snoozeTasks([same.id], again, { [same.id]: until.getTime() })).toMatchObject({ snoozed: 1 });
      expect(get(same.id)!.snoozedUntil).toEqual(again);
    });

    it('is saved at once, without waiting for the usual delayed save', async () => {
      const { s, add } = await setup();
      const t = add({ reminder: day(0, 9) });
      await vi.advanceTimersByTimeAsync(5000); // the add is saved
      const until = new Date(NOW.getTime() + 5000 + 10 * MIN);
      s().snoozeTasks([t.id], until); // no timers advanced after this: only an immediate write can have saved it
      const { STORAGE_KEY } = await import('../../utils/storage.ts');
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}') as { tasks?: { id: string; snoozedUntil?: string }[] };
      expect(saved.tasks?.find((task) => task.id === t.id)?.snoozedUntil).toBe(until.toISOString());
    });

    it('can cover as many tasks as the app holds', async () => {
      await setup();
      const { MAX_SNOOZE_IDS } = await import('./taskActions.ts');
      const { MAX_TASKS } = await import('../../utils/backup.ts');
      expect(MAX_SNOOZE_IDS).toBe(MAX_TASKS);
    });

    it('leaves completed and deleted tasks alone and counts them', async () => {
      const { s, add, get } = await setup();
      const done = add({ reminder: day(0, 9) }, 'Done one');
      const open = add({ reminder: day(0, 9) }, 'Open one');
      s().toggleTask(done.id);
      const result = s().snoozeTasks([done.id, open.id, 'gone'], new Date(NOW.getTime() + 10 * MIN));
      expect(result).toEqual({ snoozed: 1, alreadyDone: 1, missing: 1, changed: 0 });
      expect(get(done.id)!.snoozedUntil).toBeUndefined();
      expect(get(done.id)!.completed).toBe(true);
    });
  });

  describe('when the snooze is dropped', () => {
    async function snoozed(options: Parameters<ReturnType<Awaited<ReturnType<typeof setup>>['s']>['addTask']>[2]) {
      const ctx = await setup();
      const t = ctx.add(options);
      ctx.s().snoozeTasks([t.id], new Date(NOW.getTime() + 10 * MIN));
      return { ...ctx, t };
    }

    it('is kept when the details panel saves unchanged reminder fields with a new title', async () => {
      const { s, t, get } = await snoozed({ reminder: day(0, 9) });
      s().updateTask(t.id, { title: 'Ship invoice now', reminder: day(0, 9), dueDate: undefined });
      expect(get(t.id)!.snoozedUntil).toEqual(new Date(NOW.getTime() + 10 * MIN));
    });

    it('is not set or replaced through updateTask', async () => {
      const { s, t, get } = await snoozed({ reminder: day(0, 9) });
      s().updateTask(t.id, { snoozedUntil: day(5) });
      expect(get(t.id)!.snoozedUntil).toEqual(new Date(NOW.getTime() + 10 * MIN));
    });

    it('goes when the reminder is changed', async () => {
      const { s, t, get } = await snoozed({ reminder: day(0, 9) });
      s().updateTask(t.id, { reminder: day(1, 9) });
      expect(get(t.id)!.snoozedUntil).toBeUndefined();
    });

    it('goes when the due date or time of a "remind before" moves', async () => {
      const a = await snoozed({ dueDate: day(0), dueTime: 600, remindBefore: 0 });
      a.s().updateTask(a.t.id, { dueTime: 660 });
      expect(a.get(a.t.id)!.snoozedUntil).toBeUndefined();

      const b = await snoozed({ dueDate: day(0), dueTime: 600, remindBefore: 0 });
      b.s().updateManyTasks([b.t.id], { dueDate: day(2) });
      expect(b.get(b.t.id)!.snoozedUntil).toBeUndefined();
    });

    it('stays when a bulk change does not move the reminder', async () => {
      const { s, t, get } = await snoozed({ reminder: day(0, 9) });
      s().updateManyTasks([t.id], { important: true });
      expect(get(t.id)!.snoozedUntil).toEqual(new Date(NOW.getTime() + 10 * MIN));
    });

    it('goes when the task is completed, and reopening does not bring it back', async () => {
      const { s, t, get } = await snoozed({ reminder: day(0, 9) });
      s().toggleTask(t.id);
      expect(get(t.id)!.snoozedUntil).toBeUndefined();
      s().toggleTask(t.id);
      expect(get(t.id)!.snoozedUntil).toBeUndefined();
    });

    it('comes back with Undo after completing, and alerts at its time', async () => {
      const { s, t, get } = await snoozed({ reminder: new Date(NOW.getTime() - MIN) });
      const { useToastStore } = await import('../toastStore.ts');
      s().toggleTask(t.id);
      expect(get(t.id)!.snoozedUntil).toBeUndefined();
      expect(useToastStore.getState().undoLatest()).toBe(true);
      expect(get(t.id)).toMatchObject({ completed: false, snoozedUntil: new Date(NOW.getTime() + 10 * MIN) });
      const later = NOW.getTime() + 10 * MIN;
      expect(dueReminders(toReminderTasks(s().tasks), { [t.id]: NOW.getTime() - MIN }, later, 0).map((d) => d.time)).toEqual([later]);
    });

    it('goes when many tasks are completed at once', async () => {
      const { s, t, get } = await snoozed({ reminder: day(0, 9) });
      s().completeManyTasks([t.id], true);
      expect(get(t.id)!.snoozedUntil).toBeUndefined();
    });

    it('is not copied to the next occurrence of a repeating task', async () => {
      const { s, t } = await snoozed({ dueDate: day(0), dueTime: 600, remindBefore: 0, repeat: 'daily' });
      s().toggleTask(t.id);
      const next = s().tasks.find((task) => task.id !== t.id)!;
      expect(next).toBeDefined();
      expect(next.snoozedUntil).toBeUndefined();
    });
  });

  describe('a snooze whose time passed while the app was in the background', () => {
    it('still alerts after an unrelated edit made after its time', async () => {
      const { s, add } = await setup();
      const t = add({ reminder: new Date(NOW.getTime() - MIN) });
      const until = new Date(NOW.getTime() + 10 * MIN);
      s().snoozeTasks([t.id], until);
      const ledger = { [t.id]: NOW.getTime() - MIN }; // the original was delivered
      vi.setSystemTime(until.getTime() + 5 * MIN); // the snooze came due while nothing could show it
      s().updateTask(t.id, { title: 'Renamed later' });
      const due = dueReminders(toReminderTasks(s().tasks), ledger, until.getTime() + 6 * MIN, 0);
      expect(due.map((item) => item.time)).toEqual([until.getTime()]);
    });
  });

  describe('the original reminder does not alert again', () => {
    it('after the snooze has alerted, or after the snooze was dropped by an edit', async () => {
      const { s, add } = await setup();
      const original = new Date(NOW.getTime() - 5 * MIN);
      vi.setSystemTime(original.getTime() - 60 * MIN);
      const t = add({ reminder: original });
      vi.setSystemTime(NOW);

      // The original alerted and was written down
      let ledger: Record<string, number> = {};
      expect(dueReminders(toReminderTasks(s().tasks), ledger, NOW.getTime(), 0)).toHaveLength(1);
      ledger = { [t.id]: original.getTime() };

      // Snoozed 10 minutes: nothing now, the snooze alerts at its time
      s().snoozeTasks([t.id], new Date(NOW.getTime() + 10 * MIN));
      expect(dueReminders(toReminderTasks(s().tasks), ledger, NOW.getTime(), 0)).toHaveLength(0);
      const later = NOW.getTime() + 10 * MIN;
      const due = dueReminders(toReminderTasks(s().tasks), ledger, later, 0);
      expect(due.map((item) => item.time)).toEqual([later]);
      ledger = { [t.id]: later }; // the ledger now holds the snooze time, not the original

      // The title is edited: the snooze stays, nothing new is due
      vi.setSystemTime(later + MIN);
      s().updateTask(t.id, { title: 'Renamed' });
      expect(dueReminders(toReminderTasks(s().tasks), ledger, later + MIN, 0)).toHaveLength(0);

      // The task's reminder is set back to the same past time by another edit path: the snooze goes, and the
      // original (older than the edit) does not alert again although the ledger no longer holds it
      s().updateTask(t.id, { reminder: new Date(original.getTime() + 1000) });
      expect(s().tasks[0].snoozedUntil).toBeUndefined();
      expect(dueReminders(toReminderTasks(s().tasks), ledger, later + 2 * MIN, 0)).toHaveLength(0);
    });
  });

  describe('applyReminderAction', () => {
    it('a late tap on a reminder that was removed meanwhile changes nothing and says so', async () => {
      const { s, add, actions, get, lastToast } = await setup();
      const t = add({ reminder: day(0, 9) });
      s().updateTask(t.id, { reminder: undefined });
      expect(actions.applyReminderAction('snooze-10', [t.id])).toMatchObject({ snoozed: 0, changed: 1 });
      expect(get(t.id)!.snoozedUntil).toBeUndefined();
      expect(lastToast()).toMatchObject({ title: 'Reminder changed' });
    });

    it('snoozes from the click time, so the same click applied twice (two tabs) gives one snooze', async () => {
      const { s, add, actions, get } = await setup();
      const t = add({ reminder: day(0, 9) });
      const at = NOW.getTime() - 3000;
      const first = actions.applyReminderAction('snooze-10', [t.id], at);
      vi.setSystemTime(NOW.getTime() + 1500);
      const second = actions.applyReminderAction('snooze-10', [t.id], at);
      expect(first).toMatchObject({ kind: 'snoozed', snoozed: 1 });
      expect(second).toMatchObject({ kind: 'snoozed', snoozed: 1 });
      expect(get(t.id)!.snoozedUntil).toEqual(new Date(at + 10 * MIN));
      expect(s().tasks).toHaveLength(1);
    });

    it('says when it was snoozed until', async () => {
      const { add, actions, lastToast, clock } = await setup();
      const t = add({ reminder: day(0, 9) });
      actions.applyReminderAction('snooze-60', [t.id], NOW.getTime());
      expect(lastToast()).toMatchObject({ title: `Snoozed until ${clock(11)}`, variant: 'success' });
      actions.applyReminderAction('snooze-tomorrow', [t.id], NOW.getTime());
      expect(lastToast()).toMatchObject({ title: `Snoozed until tomorrow ${clock(9)}` });
    });

    it('Done completes the task once, and a second Done never reopens it', async () => {
      const { add, actions, get, lastToast } = await setup();
      const t = add({ reminder: day(0, 9) });
      expect(actions.applyReminderAction('done', [t.id])).toEqual({ kind: 'done' });
      expect(get(t.id)!.completed).toBe(true);
      expect(actions.applyReminderAction('done', [t.id])).toEqual({ kind: 'already-done' });
      expect(get(t.id)!.completed).toBe(true);
      expect(lastToast()).toMatchObject({ title: 'Already done' });
    });

    it('snooze on a task completed meanwhile changes nothing and says so', async () => {
      const { s, add, actions, get, lastToast } = await setup();
      const t = add({ reminder: day(0, 9) });
      s().toggleTask(t.id);
      expect(actions.applyReminderAction('snooze-10', [t.id])).toMatchObject({ kind: 'snoozed', snoozed: 0, alreadyDone: 1 });
      expect(get(t.id)).toMatchObject({ completed: true, snoozedUntil: undefined });
      expect(lastToast()).toMatchObject({ title: 'Already done' });
    });

    it('a deleted task says it is gone, for Done and for snooze', async () => {
      const { s, add, actions, lastToast } = await setup();
      const t = add({ reminder: day(0, 9) });
      s().deleteTask(t.id);
      expect(actions.applyReminderAction('done', [t.id])).toEqual({ kind: 'missing' });
      expect(lastToast()).toMatchObject({ title: 'That task is not here any more' });
      expect(actions.applyReminderAction('snooze-10', [t.id])).toMatchObject({ snoozed: 0, missing: 1 });
      expect(lastToast()).toMatchObject({ title: 'That task is not here any more' });
    });

    it('"Snooze all" snoozes the open ones and says how many were skipped', async () => {
      const { s, add, actions, get, lastToast, clock } = await setup();
      const a = add({ reminder: day(0, 9) }, 'A');
      const b = add({ reminder: day(0, 9) }, 'B');
      const c = add({ reminder: day(0, 9) }, 'C');
      s().toggleTask(c.id);
      actions.applyReminderAction('snooze-10', [a.id, b.id, c.id, 'gone'], NOW.getTime());
      expect(get(a.id)!.snoozedUntil).toEqual(new Date(NOW.getTime() + 10 * MIN));
      expect(get(b.id)!.snoozedUntil).toEqual(new Date(NOW.getTime() + 10 * MIN));
      expect(lastToast()).toMatchObject({ title: `2 reminders snoozed until ${clock(10, 10)}`, description: '2 were already done, deleted or changed.' });
    });

    it('Done with several ids (never offered for a summary) completes only the first', async () => {
      const { add, actions, get } = await setup();
      const a = add({ reminder: day(0, 9) }, 'A');
      const b = add({ reminder: day(0, 9) }, 'B');
      actions.applyReminderAction('done', [a.id, b.id]);
      expect(get(a.id)!.completed).toBe(true);
      expect(get(b.id)!.completed).toBe(false);
    });

    it('does nothing without a task', async () => {
      const { actions } = await setup();
      expect(actions.applyReminderAction('snooze-10', [])).toEqual({ kind: 'nothing' });
      expect(actions.applyReminderAction('done', [''])).toEqual({ kind: 'nothing' });
    });
  });

  describe('snooze times and buttons', () => {
    it('10 min and 1 hour count from the click; tomorrow is 9:00 on the next calendar day', async () => {
      const { actions } = await setup();
      expect(actions.snoozeEnd('snooze-10', NOW)).toEqual(new Date(NOW.getTime() + 10 * MIN));
      expect(actions.snoozeEnd('snooze-60', NOW)).toEqual(new Date(NOW.getTime() + 60 * MIN));
      expect(actions.snoozeEnd('snooze-tomorrow', NOW)).toEqual(new Date(2026, 10, 26, 9, 0));
      // Just after midnight "tomorrow" is the day after, not the same morning
      expect(actions.snoozeEnd('snooze-tomorrow', new Date(2026, 10, 26, 0, 5))).toEqual(new Date(2026, 10, 27, 9, 0));
      // Just before midnight, the very next morning
      expect(actions.snoozeEnd('snooze-tomorrow', new Date(2026, 10, 25, 23, 59))).toEqual(new Date(2026, 10, 26, 9, 0));
    });

    it('tomorrow 9:00 stays 9:00 local time across a change of the clocks (Europe/Berlin)', async () => {
      const { actions } = await setup();
      vi.stubEnv('TZ', 'Europe/Berlin'); // a zone with clock changes, so the test means the same on any machine
      try {
        // The nights the clocks go forward (29 March 2026) and back (25 October 2026), from the evening before
        for (const [from, hoursAhead] of [[new Date(2026, 2, 28, 20, 0), 12], [new Date(2026, 9, 24, 20, 0), 14]] as const) {
          expect(from.getTimezoneOffset()).not.toBe(new Date(from.getTime() + 24 * 60 * MIN).getTimezoneOffset()); // the zone really switched
          const end = actions.snoozeEnd('snooze-tomorrow', from);
          expect([end.getDate(), end.getHours(), end.getMinutes()]).toEqual([from.getDate() + 1, 9, 0]);
          expect((end.getTime() - from.getTime()) / (60 * MIN)).toBe(hoursAhead); // 13 hours by the clock, 12 or 14 in real time
        }
      } finally {
        vi.unstubAllEnvs();
      }
    });

    it('a click time is used only when it is real, not in the future and recent', async () => {
      const { actions } = await setup();
      const now = NOW.getTime();
      expect(actions.clickTime(now - 1000, now)).toBe(now - 1000);
      expect(actions.clickTime(now + 1000, now)).toBe(now);
      expect(actions.clickTime(now - 60 * MIN, now)).toBe(now);
      expect(actions.clickTime('123', now)).toBe(now);
      expect(actions.clickTime(Number.NaN, now)).toBe(now);
      expect(actions.clickTime(undefined, now)).toBe(now);
    });

    it('only known action names pass', async () => {
      const { actions } = await setup();
      for (const name of ['snooze-10', 'snooze-60', 'snooze-tomorrow', 'done', 'open']) expect(actions.isReminderAction(name)).toBe(true);
      for (const name of ['snooze-5', 'delete', '', null, 10]) expect(actions.isReminderAction(name)).toBe(false);
    });

    it('a single reminder gets the three snoozes, then Done and Open; a summary only "Snooze all"', async () => {
      const { actions, clock } = await setup();
      const run = vi.fn();
      const single = actions.reminderButtons({ tag: 't', title: 'Ship invoice', body: 'Reminder · due 15:00', taskId: 'a' }, run);
      expect(single.map((group) => group.buttons.map((button) => button.label))).toEqual([['10 min', '1 hour', `Tomorrow ${clock(9)}`], ['Done', 'Open']]);
      expect(single[0].buttons[0].ariaLabel).toBe('Snooze 10 minutes');
      single[1].buttons[0].onClick();
      expect(run).toHaveBeenCalledWith('done', ['a']);

      const summary = actions.reminderButtons({ tag: 's', title: '4 reminders', body: 'A, B, C and 1 more', taskIds: ['a', 'b', 'c', 'd'] }, run);
      expect(summary).toHaveLength(1);
      expect(summary[0].label).toBe('Snooze all');
      expect(summary[0].buttons[2].ariaLabel).toBe(`Snooze all until tomorrow ${clock(9)}`);
      summary[0].buttons[1].onClick();
      expect(run).toHaveBeenLastCalledWith('snooze-60', ['a', 'b', 'c', 'd']);

      expect(actions.reminderButtons({ tag: 'x', title: 'Test', body: '' }, run)).toEqual([]);
    });
  });

  describe('a request in the address (a notification clicked while the app was closed)', () => {
    const parse = async (query: string) => (await setup()).actions.parseReminderRequest(new URLSearchParams(query));

    it('reads the task, the button and the click time', async () => {
      expect(await parse('task=abc&do=snooze-10&at=1796515242989')).toEqual({ taskId: 'abc', action: 'snooze-10', at: 1796515242989 });
      expect(await parse('task=abc&do=done')).toEqual({ taskId: 'abc', action: 'done' });
    });

    it('opens the task for a plain click or an unknown button', async () => {
      expect(await parse('task=abc')).toEqual({ taskId: 'abc', action: 'open' });
      expect(await parse('task=abc&do=delete-all')).toEqual({ taskId: 'abc', action: 'open' });
    });

    it('ignores a click time that is not plain digits', async () => {
      for (const at of ['', '-5', '1e20', '12.5', 'abc', '99999999999999999999']) {
        expect(await parse(`task=abc&do=snooze-10&at=${encodeURIComponent(at)}`)).toEqual({ taskId: 'abc', action: 'snooze-10' });
      }
    });

    it('reads the reminder time the notification was for', async () => {
      expect(await parse('task=abc&do=snooze-10&at=5&for=1796514900000')).toEqual({ taskId: 'abc', action: 'snooze-10', at: 5, time: 1796514900000 });
      expect(await parse('task=abc&do=snooze-10&for=soon')).toEqual({ taskId: 'abc', action: 'snooze-10' });
    });

    it('never completes a task from a link: Done is asked first', async () => {
      const { add, actions, get, lastToast } = await setup();
      const t = add({ reminder: day(0, 9) });
      expect(actions.applyAddressRequest({ taskId: t.id, action: 'done' })).toEqual({ kind: 'asked' });
      expect(get(t.id)!.completed).toBe(false);
      const question = lastToast()!;
      expect(question).toMatchObject({ title: 'Mark as done?', description: '"Ship invoice"' });
      question.action!.onClick();
      expect(get(t.id)!.completed).toBe(true);
    });

    it('runs a snooze from the address, and leaves a reminder changed since the notification alone', async () => {
      const { s, add, actions, get } = await setup();
      const t = add({ reminder: day(0, 9) });
      expect(actions.applyAddressRequest({ taskId: t.id, action: 'snooze-10', at: NOW.getTime(), time: day(0, 9).getTime() })).toMatchObject({ snoozed: 1 });
      expect(get(t.id)!.snoozedUntil).toEqual(new Date(NOW.getTime() + 10 * MIN));
      const u = add({ reminder: day(0, 9) }, 'Other');
      s().updateTask(u.id, { reminder: day(0, 8) });
      expect(actions.applyAddressRequest({ taskId: u.id, action: 'snooze-10', time: day(0, 9).getTime() })).toMatchObject({ snoozed: 0, changed: 1 });
    });

    it('needs a task, and cuts a very long id', async () => {
      expect(await parse('do=done')).toBeNull();
      expect(await parse('task=&do=done')).toBeNull();
      expect((await parse(`task=${'x'.repeat(1000)}`))!.taskId).toHaveLength(200);
    });
  });

  describe('system notification buttons', () => {
    it('a single reminder gets 10 min and Done, a summary none', async () => {
      await setup();
      const { notificationButtons } = await import('../../utils/reminderNotify.ts');
      expect(notificationButtons({ tag: 't', title: 'T', body: '', taskId: 'a' })).toEqual([
        { action: 'snooze-10', title: '10 min' },
        { action: 'done', title: 'Done' },
      ]);
      expect(notificationButtons({ tag: 's', title: '2 reminders', body: '', taskIds: ['a', 'b'] })).toEqual([]);
    });

    it('are given to the service worker, and left out of the direct notification (which throws on them)', async () => {
      await setup();
      const shown: { title: string; options: NotificationOptions & { actions?: unknown } }[] = [];
      class FakeNotification {
        static permission = 'granted';
        onclick: (() => void) | null = null;
        constructor(title: string, options: NotificationOptions & { actions?: unknown }) {
          if (options.actions) throw new TypeError('Actions are only supported for persistent notifications.');
          shown.push({ title, options });
        }
        close() {}
      }
      vi.stubGlobal('Notification', FakeNotification);
      const { showSystemNotification } = await import('../../utils/reminderNotify.ts');
      const message = { tag: 't', title: 'Ship invoice', body: 'Reminder · due 15:00', taskId: 'a' };

      // No service worker: shown directly, without buttons
      vi.stubGlobal('navigator', {});
      await expect(showSystemNotification(message)).resolves.toBeUndefined();
      expect(shown).toHaveLength(1);
      expect(shown[0].options.actions).toBeUndefined();

      // With a service worker: shown there, with the two buttons and the task id in its data
      const viaWorker: (NotificationOptions & { actions?: unknown })[] = [];
      vi.stubGlobal('navigator', { serviceWorker: { getRegistration: async () => ({ showNotification: async (_title: string, options: NotificationOptions) => { viaWorker.push(options); } }) } });
      await showSystemNotification(message);
      expect(viaWorker[0].actions).toEqual([{ action: 'snooze-10', title: '10 min' }, { action: 'done', title: 'Done' }]);
      expect(viaWorker[0].data).toEqual({ taskId: 'a', time: null, profileId: 'default' });
      expect(viaWorker[0].tag).toBe('default:t'); // the tag a pushed reminder has too
      await showSystemNotification({ ...message, times: { a: 1796514900000 } });
      expect(viaWorker[1].data).toEqual({ taskId: 'a', time: 1796514900000, profileId: 'default' });
    });
  });
});
