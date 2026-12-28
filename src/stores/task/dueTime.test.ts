import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { effectiveReminder } from '../../utils/reminderTime.ts';

// The store reads localStorage when it loads, so every test builds a fresh store on top of a fake one.
async function freshStore() {
  vi.resetModules();
  const data = new Map<string, string>();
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
  await vi.advanceTimersByTimeAsync(1000);
  return { store: useTaskStore, toasts: useToastStore };
}

// Wednesday 25 November 2026, 10:00
const NOW = new Date(2026, 10, 25, 10, 0, 0);
const day = (days: number, hour = 12) => new Date(2026, 10, 25 + days, hour, 0); // as the date picker stores a day: noon

describe('due time and "remind before" in the task store', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

  async function setup() {
    const { store, toasts } = await freshStore();
    const s = () => store.getState();
    const add = (options: Parameters<ReturnType<typeof s>['addTask']>[2], title = 'Dentist') => {
      expect(s().addTask(title, 'all', options)).toBe(true);
      return s().tasks.find((t) => t.title === title)!;
    };
    const get = (id: string) => s().tasks.find((t) => t.id === id)!;
    return { s, toasts, add, get };
  }

  describe('addTask', () => {
    it('keeps a due time and a "remind before", and no fixed reminder next to it', async () => {
      const { add } = await setup();
      const t = add({ dueDate: day(1), dueTime: 900, remindBefore: 30, reminder: day(1, 9) });
      expect(t).toMatchObject({ dueTime: 900, remindBefore: 30 });
      expect(t.reminder).toBeUndefined();
      expect(effectiveReminder(t)).toEqual(new Date(2026, 10, 26, 14, 30));
    });

    it('keeps a fixed reminder as before when there is no "remind before"', async () => {
      const { add } = await setup();
      const t = add({ dueDate: day(1), reminder: day(1, 9) });
      expect(t.reminder).toEqual(day(1, 9));
      expect(t.remindBefore).toBeUndefined();
      expect(t.dueTime).toBeUndefined();
    });

    it('drops a due time that has no due date, and values that are not allowed', async () => {
      const { add } = await setup();
      expect(add({ dueTime: 900 }, 'a').dueTime).toBeUndefined();
      expect(add({ dueDate: day(1), dueTime: 1440 }, 'b').dueTime).toBeUndefined();
      expect(add({ dueDate: day(1), dueTime: 1.5 }, 'c').dueTime).toBeUndefined();
      expect(add({ dueDate: day(1), dueTime: -1 }, 'd').dueTime).toBeUndefined();
      expect(add({ dueDate: day(1), dueTime: 900, remindBefore: 1.5 }, 'e').remindBefore).toBeUndefined();
      expect(add({ dueDate: day(1), dueTime: 900, remindBefore: -1 }, 'f').remindBefore).toBeUndefined();
      expect(add({ dueDate: day(1), dueTime: 900, remindBefore: 60 * 24 * 7 * 53 }, 'g').remindBefore).toBeUndefined();
      // and a value that is not allowed does not remove the fixed reminder it was meant to replace
      expect(add({ dueDate: day(1), dueTime: 900, remindBefore: -1, reminder: day(1, 9) }, 'h').reminder).toEqual(day(1, 9));
    });

    it('says what was set in the message after adding', async () => {
      const { s, toasts, add } = await setup();
      toasts.getState().clearAllToasts();
      add({ dueDate: day(1), dueTime: 900, remindBefore: 30 });
      expect(toasts.getState().toasts.at(-1)).toMatchObject({ title: 'Added to Tasks', description: 'Due tomorrow 3:00 PM · Reminder 30 min before' });
      expect(s().tasks).toHaveLength(1);
    });

    it('says when the reminder time is already over, so no one waits for an alert', async () => {
      const { toasts, add } = await setup();
      toasts.getState().clearAllToasts();
      add({ dueDate: day(0), dueTime: 10 * 60 + 20, remindBefore: 30 }, 'late'); // due 10:20, reminder 09:50, now 10:00
      expect(toasts.getState().toasts.at(-1)?.description).toBe('Due today 10:20 AM · Reminder 30 min before (that time has already passed)');
    });
  });

  describe('updateTask', () => {
    it('changes the due time and keeps the "remind before"', async () => {
      const { s, add, get } = await setup();
      const t = add({ dueDate: day(1), dueTime: 900, remindBefore: 30 });
      s().updateTask(t.id, { dueTime: 10 * 60 });
      expect(get(t.id)).toMatchObject({ dueTime: 600, remindBefore: 30 });
      expect(effectiveReminder(get(t.id))).toEqual(new Date(2026, 10, 26, 9, 30));
    });

    it('removes the due time with the due date, and keeps the "remind before" for when a time is set again', async () => {
      const { s, add, get } = await setup();
      const t = add({ dueDate: day(1), dueTime: 900, remindBefore: 30 });
      s().updateTask(t.id, { dueDate: undefined });
      expect(get(t.id).dueTime).toBeUndefined();
      expect(get(t.id).remindBefore).toBe(30);
      expect(effectiveReminder(get(t.id))).toBeUndefined();
      s().updateTask(t.id, { dueDate: day(2), dueTime: 600 });
      expect(effectiveReminder(get(t.id))).toEqual(new Date(2026, 10, 27, 9, 30));
    });

    it('does not keep a due time for a task with no due date', async () => {
      const { s, add, get } = await setup();
      const t = add({});
      s().updateTask(t.id, { dueTime: 900, notes: 'bring the card' });
      expect(get(t.id).notes).toBe('bring the card'); // the update ran; only the time was refused
      expect(get(t.id).dueTime).toBeUndefined();
    });

    it('removes the due date and the due time together when a task that has both loses its date', async () => {
      const { s, add, get } = await setup();
      const t = add({ dueDate: day(1), dueTime: 900 });
      expect(get(t.id)).toMatchObject({ dueTime: 900 });
      expect(get(t.id).dueDate).toBeDefined();
      s().updateTask(t.id, { dueDate: undefined, dueTime: 900 });
      expect(get(t.id).dueDate).toBeUndefined();
      expect(get(t.id).dueTime).toBeUndefined();
    });

    it('drops values that are not allowed', async () => {
      const { s, add, get } = await setup();
      const t = add({ dueDate: day(1), dueTime: 900, remindBefore: 30 });
      s().updateTask(t.id, { dueTime: 2000, remindBefore: -5 });
      expect(get(t.id).dueTime).toBeUndefined();
      expect(get(t.id).remindBefore).toBeUndefined();
    });

    it('replaces a fixed reminder with a "remind before", and the other way round', async () => {
      const { s, add, get } = await setup();
      const t = add({ dueDate: day(1), dueTime: 900, reminder: day(1, 9) });
      s().updateTask(t.id, { remindBefore: 15 });
      expect(get(t.id).reminder).toBeUndefined();
      expect(get(t.id).remindBefore).toBe(15);
      s().updateTask(t.id, { reminder: day(1, 8) });
      expect(get(t.id).reminder).toEqual(day(1, 8));
      expect(get(t.id).remindBefore).toBeUndefined();
    });

    it('keeps one reminder when both arrive together: the "before" one', async () => {
      const { s, add, get } = await setup();
      const t = add({ dueDate: day(1), dueTime: 900 });
      s().updateTask(t.id, { reminder: day(1, 9), remindBefore: 30 });
      expect(get(t.id).reminder).toBeUndefined();
      expect(get(t.id).remindBefore).toBe(30);
    });

    it('removes a "remind before" when it is cleared, and leaves it alone when the key is absent', async () => {
      const { s, add, get } = await setup();
      const t = add({ dueDate: day(1), dueTime: 900, remindBefore: 30 });
      s().updateTask(t.id, { notes: 'bring the card' }); // another change, as the details panel saves one field at a time
      expect(get(t.id)).toMatchObject({ dueTime: 900, remindBefore: 30 });
      s().updateTask(t.id, { remindBefore: undefined });
      expect(get(t.id).remindBefore).toBeUndefined();
      expect(get(t.id).dueTime).toBe(900);
    });
  });

  describe('repeating tasks', () => {
    it('gives the next occurrence the same due time and "remind before", counted from its new day', async () => {
      const { s, add, get } = await setup();
      const t = add({ dueDate: day(0), dueTime: 900, remindBefore: 30, repeat: 'daily' });
      s().toggleTask(t.id);
      expect(get(t.id).completed).toBe(true);
      const next = s().tasks.find((x) => x.id !== t.id && !x.completed)!;
      expect(next).toMatchObject({ dueTime: 900, remindBefore: 30 });
      expect(new Date(next.dueDate!).getDate()).toBe(26);
      expect(effectiveReminder(next)).toEqual(new Date(2026, 10, 26, 14, 30));
    });

    it('keeps the fixed reminder rule as it was: moved by the same number of days', async () => {
      const { s, add } = await setup();
      const t = add({ dueDate: day(0), reminder: day(0, 9), repeat: 'daily' });
      s().toggleTask(t.id);
      const next = s().tasks.find((x) => x.id !== t.id && !x.completed)!;
      expect(next.reminder).toEqual(day(1, 9));
      expect(next.remindBefore).toBeUndefined();
    });
  });

  describe('bulk due date', () => {
    it('clears the due time with the date, and keeps it when the day changes', async () => {
      const { s, add, get } = await setup();
      const a = add({ dueDate: day(1), dueTime: 900, remindBefore: 30 }, 'A');
      const b = add({ dueDate: day(1), dueTime: 600 }, 'B');
      expect(s().updateManyTasks([a.id, b.id], { dueDate: day(3) })).toBe(2);
      expect(get(a.id)).toMatchObject({ dueTime: 900, remindBefore: 30 });
      expect(get(b.id).dueTime).toBe(600); // a task without a reminder keeps its time too
      expect(new Date(get(b.id).dueDate!).getDate()).toBe(28);
      expect(new Date(get(a.id).dueDate!).getDate()).toBe(28);
      expect(s().updateManyTasks([a.id, b.id], { dueDate: null })).toBe(2);
      expect(get(a.id).dueTime).toBeUndefined();
      expect(get(b.id).dueTime).toBeUndefined();
      expect(get(a.id).remindBefore).toBe(30);
    });
  });
});
