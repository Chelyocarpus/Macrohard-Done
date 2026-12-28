import { describe, expect, it } from 'vitest';
import { bulkMyDayLabel, isDueToday, isInMyDay, myDayLabel } from './myDay.ts';

const now = new Date(2026, 11, 27, 13, 0);
const day = (offset: number, hour = 0, minute = 0) => new Date(2026, 11, 27 + offset, hour, minute);

describe('who is in My Day', () => {
  it('counts every moment of today and nothing of the days beside it', () => {
    for (const dueDate of [day(0), day(0, 23, 59)]) expect(isDueToday({ dueDate }, now)).toBe(true);
    for (const dueDate of [day(-1, 23, 59), day(1), undefined, new Date(NaN)]) expect(isDueToday({ dueDate }, now)).toBe(false);
  });

  it('has a task that was added or is due today', () => {
    expect(isInMyDay({ myDay: false, dueDate: day(0) }, now)).toBe(true);
    expect(isInMyDay({ myDay: true, dueDate: day(3) }, now)).toBe(true);
    expect(isInMyDay({ myDay: false, dueDate: day(1) }, now)).toBe(false);
    expect(isInMyDay({ myDay: false }, now)).toBe(false);
  });

  it('never offers to add or remove a task due today', () => {
    for (const myDay of [true, false]) expect(myDayLabel({ myDay, dueDate: day(0) }, now)).toBe('In My Day: due today');
    expect(myDayLabel({ myDay: false, dueDate: day(1) }, now)).toBe('Add to My Day');
    expect(myDayLabel({ myDay: true }, now)).toBe('Remove from My Day');
  });

  it('says for several tasks what the button really does', () => {
    const due = { myDay: false, dueDate: day(0) };
    const added = { myDay: true };
    const neither = { myDay: false, dueDate: day(1) };
    expect(bulkMyDayLabel([due, due], now)).toBe('In My Day: all due today');
    expect(bulkMyDayLabel([added, added], now)).toBe('Remove the selected tasks from My Day');
    expect(bulkMyDayLabel([added, due], now)).toBe('Remove the selected tasks that are not due today from My Day');
    for (const tasks of [[neither], [added, neither], [due, neither], []]) {
      expect(bulkMyDayLabel(tasks, now)).toBe('Add the selected tasks to My Day');
    }
  });
});
