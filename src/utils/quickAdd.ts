import type { NewTaskOptions } from '../stores/task/types.ts';
import { getNewTaskDefaults } from './newTaskDefaults.ts';
import { parseTitleDate, type TitleDate } from './titleDate.ts';
import { minutesFromClock, nextOccurrenceDay, offsetFromParts, type OffsetUnit } from './reminderTime.ts';

/**
 * Quick-add syntax: what can be typed into the title of a new task, on top of the date words handled by `titleDate.ts`.
 *
 *   Ship invoice #work ! friday 15:00 ~30m @Clients
 *   |            |    | |      |     |    |
 *   |            |    | |      |     |    the list the task goes to (`@list`)
 *   |            |    | |      |     remind that long before the due time (`~30m`)
 *   |            |    | |      the due time (`15:00`)
 *   |            |    | the due date (the last words)
 *   |            |    important (a `!` on its own)
 *   |            the tag (`#tag`)
 *   the title that is left
 *
 * Names are matched without capitals, spaces and punctuation ("#deepwork" and "#Deep-Work" both find "Deep Work"), and
 * a short start is enough while it is unambiguous ("#wo" finds "Work" when no other tag starts with "wo").
 *
 * The due time and the reminder use only digits and symbols, so they work in any language (the day words in
 * `titleDate.ts` are English): `15:00` is a time on the 24-hour clock, `~30m` / `~2h` / `~1d` / `~1w` is a number of
 * minutes, hours, days or weeks before it, and `~0` (or `~` alone) is "at the time". A time with no day means the next
 * time the clock shows it: today if that is still ahead, otherwise tomorrow. A `~` reminder needs a typed time to count
 * from.
 *
 * Robustness / pitfalls guarded against:
 * - A time that is not a real one (`24:00`, `9:5`, `3pm`) or an amount that is not allowed (`~30`, `~30x`, `~0.5h`, more
 *   than 52 weeks) is ordinary text. The first valid time and the first valid `~` amount win; a later one stays in the
 *   title and is reported like an unknown tag. So does a `~` amount with no time to count from.
 * - A tag or list that does not exist is NOT made up and NOT dropped: the words stay in the title ("Fix bug #123",
 *   "Mail bob @ noon"), and the caller is told which ones were left, so a typo like "#wrok" is noticed instead of
 *   silently ending up as text.
 * - Words glued to a symbol are ordinary text ("Great!", "bob@mail.com"): only a word that STARTS with # or @, or is
 *   a lone "!", counts.
 * - A title that would be empty after taking the symbols out ("#work", "!") is kept as typed, so a task is never
 *   created without a title, and nothing the person typed is lost.
 * - Only the user's own lists can be named (and the default "Tasks"): the smart views (My Day, Important, Planned) are
 *   filters, not places to store a task.
 * - Two lists named in one title: the first wins, the other stays in the title and is reported as left.
 *   The same list named twice counts once, like a repeated tag.
 * - The preview while typing (utils/quickAddPreview.ts) is drawn from `tokens`, which this parser fills in as it takes each
 *   word, so what is shown before adding can't drift from what adding does.
 */

export interface NamedItem {
  id: string;
  name: string;
}

export interface QuickAddList extends NamedItem {
  isSystem?: boolean;
}

/** Why a word that looks like a shortcut was not used */
export type UnusedReason =
  | 'no-tag' | 'several-tags' // several: a short start that more than one name has
  | 'no-list' | 'several-lists' | 'second-list'
  | 'second-time' | 'second-reminder' | 'reminder-needs-time';

/** What one typed word (or day phrase) does to the new task */
export type QuickAddEffect =
  | { kind: 'tag'; name: string }
  | { kind: 'list'; name: string }
  | { kind: 'important' }
  | { kind: 'date'; date: Date }
  /** `impliedDate` is set when no day was typed, so the time also decides the day */
  | { kind: 'time'; dueTime: number; impliedDate?: Date }
  | { kind: 'reminder'; remindBefore: number }
  | { kind: 'unused'; reason: UnusedReason };

export type QuickAddToken = QuickAddEffect & {
  /** As typed: "#work", "by friday". A day phrase leaves out a shortcut typed inside it: "in 3 #work days" is "in 3 days". */
  typed: string;
  /** Place of its first word in the text, counted in words */
  index: number;
};

export interface ParsedQuickAdd {
  /** The title without the symbols and the date words */
  title: string;
  important: boolean;
  /** Ids of the tags that were named, each once */
  tagIds: string[];
  tagNames: string[];
  /** The list that was named with @, if any */
  listId?: string;
  listName?: string;
  dueDate?: Date;
  /** The time of day (minutes after midnight) typed as `15:00` */
  dueTime?: number;
  /** Minutes before the due time typed as `~30m` (0 = at the time) */
  remindBefore?: number;
  /** The `#x` / `@x` / `~x` / time words that were not used and stay in the title */
  unmatched: string[];
  /** True when anything was taken out of the title */
  recognised: boolean;
  /**
   * What each shortcut does, in the order typed. A repeated `!`, tag or list ("! !", "#work #work", "@Clients @Clients") is
   * listed once. An `unused` word stays in the title, so it is listed each time it was typed.
   */
  tokens: QuickAddToken[];
  /** Only shortcuts were typed, so none of them count and the text itself is the title */
  needsTitle: boolean;
}

/** "Deep Work", "deep-work" and "#deepwork" all become "deepwork" */
export function normalizeName(name: string): string {
  return name.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
}

/** The one item the typed name stands for: a full match first, else a short start that only one item has */
export function matchName<T extends NamedItem>(items: readonly T[], typed: string): T | null {
  const wanted = normalizeName(typed);
  if (!wanted) return null;
  const exact = items.filter((item) => normalizeName(item.name) === wanted);
  if (exact.length > 0) return exact[0];
  const starts = items.filter((item) => normalizeName(item.name).startsWith(wanted));
  return starts.length === 1 ? starts[0] : null;
}

/** No match for a typed name: is that because no item has it, or because several start with it? */
function startsSeveral(items: readonly NamedItem[], typed: string): boolean {
  const wanted = normalizeName(typed);
  return !!wanted && items.some((item) => normalizeName(item.name).startsWith(wanted));
}

/** The name after the # or @, without punctuation that belongs to the sentence ("#work," -> "work") */
function symbolName(word: string): string {
  return word.slice(1).replace(/[.,;:!?)\]]+$/, '');
}

/** A word without the punctuation that belongs to the sentence ("15:00," -> "15:00") */
const withoutSentencePunctuation = (word: string): string => word.replace(/[.,;:!?)\]]+$/, '');

/** `15:00` or `9:30`: a time on the 24-hour clock, as minutes after midnight. Anything else (`24:00`, `9:5`, `3pm`) is not a time. */
export function parseTimeToken(word: string): number | undefined {
  const match = /^(\d{1,2}):(\d{2})$/.exec(withoutSentencePunctuation(word)); // \d is ASCII digits only
  return match ? minutesFromClock(Number(match[1]), Number(match[2])) : undefined;
}

const UNIT_BY_LETTER: Record<string, OffsetUnit> = { m: 'minutes', h: 'hours', d: 'days', w: 'weeks' };

/** `~30m`, `~2h`, `~1d`, `~1w`: minutes before the due time; `~`, `~0` and `~0m` mean 0 (at the time). Anything else is not one. */
export function parseOffsetToken(word: string): number | undefined {
  if (word === '~') return 0;
  const text = withoutSentencePunctuation(word);
  if (/^~0+[mhdw]?$/.test(text)) return 0;
  const match = /^~(\d{1,6})([mhdw])$/.exec(text);
  return match ? offsetFromParts(Number(match[1]), UNIT_BY_LETTER[match[2]]) : undefined;
}

export function parseQuickAdd(
  text: string,
  context: { categories: readonly NamedItem[]; lists: readonly QuickAddList[]; now?: Date },
): ParsedQuickAdd {
  const plain = (title: string): ParsedQuickAdd => ({ title, important: false, tagIds: [], tagNames: [], unmatched: [], recognised: false, tokens: [], needsTitle: false });
  const trimmed = text.trim();
  if (!trimmed) return plain(trimmed);

  const targets = context.lists.filter((list) => !list.isSystem || list.id === 'all');
  const kept: { word: string; index: number }[] = [];
  const tokens: QuickAddToken[] = [];
  const tagIds: string[] = [];
  const tagNames: string[] = [];
  let important = false;
  let list: QuickAddList | undefined;
  let removed = 0;

  // The first valid time wins; a `~` amount only counts when there is a time to count back from
  const words = trimmed.split(/\s+/);
  const timeIndex = words.findIndex((word) => parseTimeToken(word) !== undefined);
  const dueTime = timeIndex >= 0 ? parseTimeToken(words[timeIndex]) : undefined;
  const offsetIndex = dueTime === undefined ? -1 : words.findIndex((word) => parseOffsetToken(word) !== undefined);
  const remindBefore = offsetIndex >= 0 ? parseOffsetToken(words[offsetIndex]) : undefined;

  for (const [index, word] of words.entries()) {
    const note = (effect: QuickAddEffect) => tokens.push({ ...effect, typed: word, index });
    if (index === timeIndex && dueTime !== undefined) {
      note({ kind: 'time', dueTime });
      removed++;
      continue;
    }
    if (index === offsetIndex && remindBefore !== undefined) {
      note({ kind: 'reminder', remindBefore });
      removed++;
      continue;
    }
    if (word === '!') {
      if (!important) note({ kind: 'important' });
      important = true;
      removed++;
      continue;
    }
    if (word.length > 1 && (word[0] === '#' || word[0] === '@')) {
      const name = symbolName(word);
      if (name && name[0] !== '#' && name[0] !== '@') {
        let secondList = false;
        if (word[0] === '#') {
          const tag = matchName(context.categories, name);
          if (tag) {
            if (!tagIds.includes(tag.id)) {
              tagIds.push(tag.id);
              tagNames.push(tag.name);
              note({ kind: 'tag', name: tag.name });
            }
            removed++;
            continue;
          }
        } else {
          const found = matchName(targets, name);
          if (found && found.id === list?.id) { // the same list again adds nothing, like a repeated tag
            removed++;
            continue;
          }
          secondList = !!found && !!list;
          if (found && !list) {
            list = found;
            note({ kind: 'list', name: found.name });
            removed++;
            continue;
          }
        }
        // "#123" is far more likely a number than a tag that was mistyped, so it is not reported
        if (word[0] === '@') note({ kind: 'unused', reason: secondList ? 'second-list' : startsSeveral(targets, name) ? 'several-lists' : 'no-list' });
        else if (!/^\d+$/.test(name)) note({ kind: 'unused', reason: startsSeveral(context.categories, name) ? 'several-tags' : 'no-tag' });
      }
    }
    // A real time or `~` amount that was not used (a second one, or no time to count from) stays in the title and is reported
    if (parseTimeToken(word) !== undefined) note({ kind: 'unused', reason: 'second-time' });
    else if (parseOffsetToken(word) !== undefined) note({ kind: 'unused', reason: dueTime === undefined ? 'reminder-needs-time' : 'second-reminder' });
    kept.push({ word, index });
  }
  const unmatched = tokens.filter((token) => token.kind === 'unused').map((token) => token.typed);

  /** Adds the day phrase that `parseTitleDate` took from the end of the kept words, at the place it was typed */
  const withDate = (found: TitleDate): QuickAddToken[] => {
    let end = kept.length;
    while (end > 0 && /^[.!?]+$/.test(kept[end - 1].word)) end--; // "friday ?" ends in a word that is only punctuation
    const start = Math.max(0, end - found.phrase.split(/\s+/).length);
    const date: QuickAddToken = { kind: 'date', date: found.dueDate, typed: found.phrase, index: kept[start].index };
    return [...tokens, date].sort((a, b) => a.index - b.index);
  };

  // Nothing taken out, or nothing left of the title: the text is used exactly as typed
  const rest = kept.map(({ word }) => word).join(' ');
  if (removed === 0 || !rest) {
    const found = parseTitleDate(trimmed, context.now);
    return found
      ? { ...plain(found.title), dueDate: found.dueDate, unmatched, recognised: true, tokens: withDate(found) }
      : { ...plain(trimmed), unmatched, tokens: rest ? tokens : [], needsTitle: !rest };
  }

  const dated = parseTitleDate(rest, context.now);
  // A typed day wins; a time on its own means the next time the clock shows it
  const dueDate = dated?.dueDate ?? (dueTime !== undefined ? nextOccurrenceDay(context.now ?? new Date(), dueTime) : undefined);
  return {
    title: dated ? dated.title : rest,
    important,
    tagIds,
    tagNames,
    listId: list?.id,
    listName: list?.name,
    dueDate,
    dueTime: dueDate ? dueTime : undefined,
    remindBefore: dueDate && dueTime !== undefined ? remindBefore : undefined,
    unmatched,
    recognised: true,
    tokens: dated
      ? withDate(dated)
      : tokens.map((token) => (token.kind === 'time' && dueDate ? { ...token, impliedDate: dueDate } : token)),
    needsTitle: false,
  };
}

export interface QuickAddPlan {
  title: string;
  listId: string;
  options: NewTaskOptions;
  parsed: ParsedQuickAdd;
}

/**
 * Everything a new task is created with: what the current view needs (its list or tag, My Day, Important, due today in
 * Planned) combined with what was typed. Typed things win where they conflict (a due date, a list); tags are added to
 * the view's own tag.
 */
export function planQuickAdd(
  text: string,
  context: {
    view: string;
    currentListId?: string;
    currentCategoryId?: string;
    categories: readonly NamedItem[];
    lists: readonly QuickAddList[];
    now?: Date;
  },
): QuickAddPlan {
  const { listId: viewListId, ...defaults } = getNewTaskDefaults(context.view, context.currentListId, context.currentCategoryId);
  const parsed = parseQuickAdd(text, context);
  const categoryIds = Array.from(new Set([...(defaults.categoryIds ?? []), ...parsed.tagIds]));
  return {
    title: parsed.title,
    listId: parsed.listId ?? viewListId,
    options: {
      ...defaults,
      ...(parsed.important ? { important: true } : {}),
      ...(parsed.dueDate ? { dueDate: parsed.dueDate } : {}),
      ...(parsed.dueDate && parsed.dueTime !== undefined ? { dueTime: parsed.dueTime } : {}),
      ...(parsed.remindBefore !== undefined ? { remindBefore: parsed.remindBefore } : {}),
      ...(categoryIds.length > 0 ? { categoryIds } : {}),
    },
    parsed,
  };
}
