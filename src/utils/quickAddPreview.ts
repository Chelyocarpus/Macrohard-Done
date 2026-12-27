import { dueWithTime, reminderWords } from './addedTask.ts';
import { formatClock } from './dateUtils.ts';
import { effectiveReminder } from './reminderTime.ts';
import type { ParsedQuickAdd, QuickAddEffect, QuickAddToken, UnusedReason } from './quickAdd.ts';

/** The words for the row of chips over the add bar: what each typed shortcut will do (components/QuickAddPreview.tsx). */

export interface QuickAddChip {
  kind: QuickAddEffect['kind'];
  /** What was typed: "~30m" */
  typed: string;
  /** What it does: "Reminder 30 min before" */
  result: string;
  /** Worth a second look: the word was not used, or its reminder can no longer alert */
  warning: boolean;
}

const UNUSED_WORDS: Record<UnusedReason, string> = {
  'no-tag': 'No tag with this name',
  'several-tags': 'Fits several tags',
  'no-list': 'No list with this name',
  'several-lists': 'Fits several lists',
  'second-list': 'Only one list counts',
  'second-time': 'Only one time counts',
  'second-reminder': 'Only one reminder counts',
  'reminder-needs-time': 'Needs a time such as 15:00',
};

/** Is the last word still being typed? Until a space follows, "#wo" may well become "#work", so it is no mistake yet. */
function isStillTyping(text: string, token: QuickAddToken): boolean {
  return !/\s$/.test(text) && token.index === text.trim().split(/\s+/).length - 1;
}

export function quickAddChips(text: string, parsed: ParsedQuickAdd, now: Date = new Date()): QuickAddChip[] {
  return parsed.tokens.map((token): QuickAddChip => {
    const chip = (result: string, warning = false): QuickAddChip => ({ kind: token.kind, typed: token.typed, result, warning });
    switch (token.kind) {
      case 'tag': return chip(`Tag ${token.name}`);
      case 'list': return chip(`List ${token.name}`);
      case 'important': return chip('Important');
      case 'date': return chip(`Due ${dueWithTime(token.date)}`);
      case 'time':
        return chip(token.impliedDate
          ? `Due ${dueWithTime(token.impliedDate, token.dueTime)}`
          : formatClock(Math.floor(token.dueTime / 60), token.dueTime % 60));
      case 'reminder': {
        const at = effectiveReminder({ dueDate: parsed.dueDate, dueTime: parsed.dueTime, remindBefore: token.remindBefore });
        const passed = !!at && at.getTime() <= now.getTime();
        return chip(reminderWords(token.remindBefore, passed), passed);
      }
      case 'unused':
        return chip(`${UNUSED_WORDS[token.reason]}, stays in the title`, !isStillTyping(text, token));
    }
  });
}

/** The help behind the "?" button, and in the keyboard shortcuts window: one row for each thing that can be typed */
export const QUICK_ADD_HELP: readonly { typed: string; does: string }[] = [
  { typed: '#work', does: 'Adds a tag you already have' },
  { typed: '@Clients', does: 'Puts the task in a list you already have' },
  { typed: '!', does: 'Marks it important' },
  { typed: 'friday', does: 'Sets the due day, at the end of the title. Also today, tomorrow, next week or in 3 days' },
  { typed: '15:00', does: 'Sets the due time, on the 24-hour clock' },
  { typed: '~30m', does: 'Reminds you before the due time. Needs a typed time such as 15:00. Use m, h, d or w for minutes, hours, days or weeks' },
];

export const QUICK_ADD_HELP_EXAMPLE = 'Ship invoice #work ! friday 15:00 ~30m @Clients';
