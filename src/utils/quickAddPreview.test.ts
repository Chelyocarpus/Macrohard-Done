import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseQuickAdd } from './quickAdd.ts';
import { QUICK_ADD_HELP, QUICK_ADD_HELP_EXAMPLE, quickAddChips } from './quickAddPreview.ts';

// Wednesday 25 November 2026, 10:00
const NOW = new Date(2026, 10, 25, 10, 0, 0);
const categories = [
  { id: 'c-work', name: 'work' },
  { id: 'c-home', name: 'Home' },
  { id: 'c-hobby', name: 'Hobby' },
];
const lists = [
  { id: 'all', name: 'Tasks', isSystem: true },
  { id: 'l-clients', name: 'Clients' },
  { id: 'l-groceries', name: 'Groceries' },
];

// "Today" and "tomorrow" in the words are read from the real clock, so it is set to the same moment as `now`
beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(NOW); });
afterEach(() => { vi.useRealTimers(); });

const parse = (text: string) => parseQuickAdd(text, { categories, lists, now: NOW });
/** "typed > result", with "!" in front of a warning. Intl puts a narrow space before AM and PM. */
const chips = (text: string) =>
  quickAddChips(text, parse(text), NOW).map((chip) => `${chip.warning ? '! ' : ''}${chip.typed} > ${chip.result}`.replace(/\s/g, ' '));

describe('quickAddChips', () => {
  it('says what each part of the help example does, in the order typed', () => {
    expect(chips(QUICK_ADD_HELP_EXAMPLE)).toEqual([
      '#work > Tag work',
      '! > Important',
      'friday > Due Friday',
      '15:00 > 3:00 PM',
      '~30m > Reminder 30 min before',
      '@Clients > List Clients',
    ]);
  });

  it('shows the full name behind a short start', () => {
    expect(chips('Call #wo @gro ')).toEqual(['#wo > Tag work', '@gro > List Groceries']);
  });

  it('puts the day in the time chip when no day was typed', () => {
    expect(chips('Call 15:00')).toEqual(['15:00 > Due today 3:00 PM']);
    expect(chips('Call 9:00')).toEqual(['9:00 > Due tomorrow 9:00 AM']);
  });

  it('keeps a day phrase of several words together, at the place it was typed', () => {
    expect(chips('Call in 3 #work days !')).toEqual(['in 3 days > Due Saturday', '#work > Tag work', '! > Important']);
    expect(chips('Call by friday ? #work')).toEqual(['by friday > Due Friday', '#work > Tag work']);
    expect(chips('Call   next   week')).toEqual(['next   week > Due Nov 30, 2026']);
  });

  it('warns about words that are not used, and says why', () => {
    expect(chips('Call #wrok @nope now')).toEqual([
      '! #wrok > No tag with this name, stays in the title',
      '! @nope > No list with this name, stays in the title',
    ]);
    expect(chips('Call #ho now')).toEqual(['! #ho > Fits several tags, stays in the title']);
    expect(chips('Call @Clients @Groceries now')).toEqual(['@Clients > List Clients', '! @Groceries > Only one list counts, stays in the title']);
    expect(chips('Call 15:00 16:00 now')).toEqual(['15:00 > Due today 3:00 PM', '! 16:00 > Only one time counts, stays in the title']);
    expect(chips('Call 15:00 ~5m ~10m now')).toEqual([
      '15:00 > Due today 3:00 PM', '~5m > Reminder 5 min before', '! ~10m > Only one reminder counts, stays in the title',
    ]);
    expect(chips('Call ~30m now')).toEqual(['! ~30m > Needs a time such as 15:00, stays in the title']);
  });

  it('does not warn about a word that is still being typed', () => {
    expect(chips('Call #wro')).toEqual(['#wro > No tag with this name, stays in the title']);
    expect(chips('Call #wro ')).toEqual(['! #wro > No tag with this name, stays in the title']);
  });

  it('warns about a reminder whose time is over', () => {
    expect(chips('Call today 10:10 ~30m')).toEqual([
      'today > Due today', '10:10 > 10:10 AM', '! ~30m > Reminder 30 min before (that time has already passed)',
    ]);
  });

  it('lists a repeated shortcut once', () => {
    expect(chips('Call ! ! #work #Work @Clients @cli')).toEqual(['! > Important', '#work > Tag work', '@Clients > List Clients']);
  });

  it('shows nothing for a plain title', () => {
    for (const text of ['', '   ', 'Buy milk', 'Fix bug #123', 'Great!', 'Mail bob@mail.com']) expect(chips(text), text).toEqual([]);
  });

  it('has a row in the help for every part of the example', () => {
    const typed = parse(QUICK_ADD_HELP_EXAMPLE).tokens.map((token) => token.typed);
    expect(QUICK_ADD_HELP.map((row) => row.typed).sort()).toEqual(typed.sort());
  });
});

describe('the parsed words agree with the task', () => {
  it('reports only shortcuts as needing a title, and uses none of them', () => {
    for (const text of ['#work', '!', '15:00 ~30m', '#work ! @Clients']) {
      const parsed = parse(text);
      expect(parsed, text).toMatchObject({ title: text, tokens: [], needsTitle: true, recognised: false });
    }
    for (const text of ['', 'Call', 'Call #work', '#work @nope', 'friday']) expect(parse(text).needsTitle, text).toBe(false);
  });

  it('lists the same unused words as the message after adding', () => {
    for (const text of ['Call #wrok @nope ~30m', 'Call #wrok tomorrow', 'Call 15:00 16:00 ~1h ~2h @tasks @Clients']) {
      const parsed = parse(text);
      expect(parsed.unmatched.length, text).toBeGreaterThan(0);
      expect(parsed.tokens.filter((token) => token.kind === 'unused').map((token) => token.typed), text).toEqual(parsed.unmatched);
    }
  });
});
