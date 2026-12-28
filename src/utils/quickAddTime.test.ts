import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseOffsetToken, parseQuickAdd, parseTimeToken, planQuickAdd } from './quickAdd.ts';
import { MAX_REMIND_BEFORE_MINUTES } from './reminderTime.ts';

// Wednesday 25 November 2026, 10:00
const NOW = new Date(2026, 10, 25, 10, 0, 0);
const at = (hour: number, minute = 0, second = 0) => new Date(2026, 10, 25, hour, minute, second);
const midnight = (days: number) => new Date(2026, 10, 25 + days);

const categories = [{ id: 'c-work', name: 'work' }];
const lists = [
  { id: 'all', name: 'Tasks', isSystem: true },
  { id: 'l-clients', name: 'Clients' },
];
const ctx = (now = NOW) => ({ categories, lists, now });

describe('parseTimeToken', () => {
  it('reads a time on the 24-hour clock', () => {
    expect(parseTimeToken('15:00')).toBe(900);
    expect(parseTimeToken('9:30')).toBe(570);
    expect(parseTimeToken('00:00')).toBe(0);
    expect(parseTimeToken('23:59')).toBe(1439);
  });

  it('ignores punctuation that belongs to the sentence', () => {
    expect(parseTimeToken('15:00,')).toBe(900);
    expect(parseTimeToken('15:00.')).toBe(900);
  });

  it('leaves everything else as text', () => {
    for (const word of ['24:00', '23:60', '9:5', '3pm', '3:00pm', '15', '15:0', ':30', '15:00:00', '1500', 'v2:10x', '١٥:٠٠', '15.00', '']) {
      expect(parseTimeToken(word), word).toBeUndefined();
    }
  });
});

describe('parseOffsetToken', () => {
  it('reads minutes, hours, days and weeks before', () => {
    expect(parseOffsetToken('~5m')).toBe(5);
    expect(parseOffsetToken('~30m')).toBe(30);
    expect(parseOffsetToken('~2h')).toBe(120);
    expect(parseOffsetToken('~1d')).toBe(1440);
    expect(parseOffsetToken('~1w')).toBe(10080);
    expect(parseOffsetToken('~52w')).toBe(MAX_REMIND_BEFORE_MINUTES);
  });

  it('reads "at the time" as 0', () => {
    for (const word of ['~', '~0', '~0m', '~00h']) expect(parseOffsetToken(word), word).toBe(0);
  });

  it('leaves everything else as text', () => {
    for (const word of ['~30', '~30x', '~0.5h', '~-5m', '~53w', '~525000m', '30m', '~m', '~ 30m', '~~5m', 'x~5m', '~٣٠m', '~5M', '']) {
      expect(parseOffsetToken(word), word).toBeUndefined();
    }
  });
});

describe('a time and a reminder typed into the title (digits and symbols only)', () => {
  it('reads a day word, a time and a reminder together', () => {
    const parsed = parseQuickAdd('Zahnarzt tomorrow 15:00 ~30m', ctx());
    expect(parsed).toMatchObject({ title: 'Zahnarzt', dueTime: 900, remindBefore: 30, unmatched: [], recognised: true });
    expect(parsed.dueDate).toEqual(midnight(1));
  });

  it('works for titles in other languages and scripts, with the tokens anywhere', () => {
    for (const title of ['明日 会議', 'Zahnarzt', 'اجتماع الفريق', 'Встреча с врачом', 'ミーティング 🦷', 'Café ☕']) {
      for (const text of [`${title} 15:00 ~15m`, `15:00 ~15m ${title}`, `${title} ~15m 15:00`, `~15m ${title} 15:00`]) {
        const parsed = parseQuickAdd(text, ctx());
        expect(parsed.title, text).toBe(title);
        expect(parsed.dueTime, text).toBe(900);
        expect(parsed.remindBefore, text).toBe(15);
        expect(parsed.dueDate, text).toEqual(at(0)); // 10:00 now: 15:00 is still ahead, so today
        expect(parsed.unmatched, text).toEqual([]);
      }
    }
  });

  it('combines with tags, importance, a list and a day word, in any order', () => {
    const parsed = parseQuickAdd('Ship invoice #work ! friday 15:00 ~1h @Clients', ctx());
    expect(parsed).toMatchObject({ title: 'Ship invoice', important: true, tagIds: ['c-work'], listId: 'l-clients', dueTime: 900, remindBefore: 60 });
    expect(parsed.dueDate).toEqual(midnight(2)); // Friday 27 November
    const shuffled = parseQuickAdd('~1h @Clients Ship 15:00 invoice ! #work friday', ctx());
    expect(shuffled).toMatchObject({ title: 'Ship invoice', important: true, tagIds: ['c-work'], listId: 'l-clients', dueTime: 900, remindBefore: 60 });
    expect(shuffled.dueDate).toEqual(midnight(2));
  });

  it('accepts sentence punctuation after a token', () => {
    const parsed = parseQuickAdd('Call Mom 15:00, ~30m.', ctx());
    expect(parsed).toMatchObject({ title: 'Call Mom', dueTime: 900, remindBefore: 30 });
  });

  it('reads "at the time"', () => {
    expect(parseQuickAdd('Call Mom 15:00 ~', ctx())).toMatchObject({ title: 'Call Mom', dueTime: 900, remindBefore: 0 });
    expect(parseQuickAdd('Call Mom 15:00 ~0', ctx())).toMatchObject({ remindBefore: 0 });
  });

  it('takes a time with no reminder as just a due time', () => {
    const parsed = parseQuickAdd('Call Mom 15:00', ctx());
    expect(parsed).toMatchObject({ title: 'Call Mom', dueTime: 900, recognised: true });
    expect(parsed.remindBefore).toBeUndefined();
  });
});

describe('a time with no day means the next time the clock shows it', () => {
  const dayOf = (now: Date) => parseQuickAdd('Call Mom 15:00', ctx(now)).dueDate;

  it('is today while it is still ahead', () => {
    expect(dayOf(at(10, 0))).toEqual(midnight(0));
    expect(dayOf(at(14, 59, 59))).toEqual(midnight(0));
  });

  it('is tomorrow once it has come, at exactly that time included', () => {
    expect(dayOf(at(15, 0, 0))).toEqual(midnight(1));
    expect(dayOf(at(15, 0, 1))).toEqual(midnight(1));
    expect(dayOf(at(16, 0))).toEqual(midnight(1));
  });

  it('crosses a month and a year', () => {
    expect(parseQuickAdd('Call Mom 15:00', ctx(new Date(2026, 11, 31, 16, 0))).dueDate).toEqual(new Date(2027, 0, 1));
  });

  it('gives way to a typed day', () => {
    const parsed = parseQuickAdd('Dentist friday 15:00', ctx(at(16, 0)));
    expect(parsed.dueDate).toEqual(midnight(2)); // not "tomorrow": Friday was typed
    expect(parseQuickAdd('Dentist today 15:00', ctx(at(16, 0))).dueDate).toEqual(midnight(0));
  });
});

describe('what stays text', () => {
  it('keeps a time that is not real, and 12-hour times, in the title', () => {
    for (const text of ['Call 24:00', 'Call 9:5', 'Call 3pm', 'Call 15.00']) {
      const parsed = parseQuickAdd(text, ctx());
      expect(parsed.title, text).toBe(text);
      expect(parsed.dueTime, text).toBeUndefined();
      expect(parsed.dueDate, text).toBeUndefined();
      expect(parsed.unmatched, text).toEqual([]);
    }
  });

  it('keeps a title that has only a time as it was typed', () => {
    const parsed = parseQuickAdd('15:00', ctx());
    expect(parsed.title).toBe('15:00');
    expect(parsed.dueTime).toBeUndefined();
    expect(parseQuickAdd('15:00 ~30m', ctx()).title).toBe('15:00 ~30m');
  });

  it('leaves titles alone that only look a little like it', () => {
    for (const text of ['Meeting notes 2026', 'Read chapter 3: Intro', 'Pay 50% ~5kg', 'Fix bug #123']) {
      const parsed = parseQuickAdd(text, ctx());
      expect(parsed.title, text).toBe(text);
      expect(parsed.dueTime, text).toBeUndefined();
      expect(parsed.remindBefore, text).toBeUndefined();
    }
  });

  it('keeps a reminder that has no time to count from, and says so', () => {
    for (const text of ['Call Mom ~30m', 'Call Mom tomorrow ~30m']) {
      const parsed = parseQuickAdd(text, ctx());
      expect(parsed.title, text).toBe(text); // nothing was taken out
      expect(parsed.remindBefore, text).toBeUndefined();
      expect(parsed.dueTime, text).toBeUndefined();
      expect(parsed.unmatched, text).toEqual(['~30m']);
    }
  });

  it('keeps a second time and a second reminder, and says so', () => {
    const times = parseQuickAdd('Call Mom 15:00 16:00', ctx());
    expect(times).toMatchObject({ title: 'Call Mom 16:00', dueTime: 900, unmatched: ['16:00'] });
    const offsets = parseQuickAdd('Call Mom 15:00 ~5m ~10m', ctx());
    expect(offsets).toMatchObject({ title: 'Call Mom ~10m', remindBefore: 5, unmatched: ['~10m'] });
  });

  it('keeps a reminder that is not allowed, without a message', () => {
    const parsed = parseQuickAdd('Call Mom 15:00 ~53w', ctx());
    expect(parsed).toMatchObject({ title: 'Call Mom ~53w', dueTime: 900, unmatched: [] });
    expect(parsed.remindBefore).toBeUndefined();
  });
});

describe('planQuickAdd with a time', () => {
  const base = { categories, lists, now: at(16, 0) };
  // The Planned view's "due today" reads the real clock, so it is set to the same moment as `now`
  beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(at(16, 0)); });
  afterEach(() => { vi.useRealTimers(); });

  it('gives the task its day, time and reminder', () => {
    const plan = planQuickAdd('Call Mom 15:00 ~30m', { ...base, view: 'all' });
    expect(plan.title).toBe('Call Mom');
    expect(plan.options).toMatchObject({ dueDate: midnight(1), dueTime: 900, remindBefore: 30 });
  });

  it('wins over the Planned view, which starts tasks due today', () => {
    const plan = planQuickAdd('Call Mom 15:00', { ...base, view: 'planned' });
    expect(plan.options.dueDate).toEqual(midnight(1)); // 16:00 now, so 15:00 is tomorrow, not today
    expect(plan.options.dueTime).toBe(900);
  });

  it('keeps the Planned view\'s day, and no time, when none is typed', () => {
    const plan = planQuickAdd('Call Mom', { ...base, view: 'planned' });
    expect(plan.options.dueDate).toEqual(midnight(0));
    expect(plan.options.dueTime).toBeUndefined();
    expect(plan.options.remindBefore).toBeUndefined();
  });
});
