import { useEffect, useReducer, useState } from 'react';
import { Bell, Calendar, Clock, List, Star, Tag, TriangleAlert, type LucideIcon } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { useDateTimePrefs } from '../stores/dateFormatStore.ts';
import { useTaskStore } from '../stores/taskStore.ts';
import { cn } from '../utils/cn.ts';
import { parseQuickAdd } from '../utils/quickAdd.ts';
import { QUICK_ADD_HELP, quickAddChips, type QuickAddChip } from '../utils/quickAddPreview.ts';

const ICONS: Record<QuickAddChip['kind'], LucideIcon> = {
  tag: Tag, list: List, important: Star, date: Calendar, time: Clock, reminder: Bell, unused: TriangleAlert,
};

/** Long enough that a screen reader hears the result of a word, not of every letter */
const ANNOUNCE_DELAY_MS = 700;

/** How often chips that depend on the time of day are worked out again while the text stays as it is */
const CLOCK_CHECK_MS = 1_000;

interface QuickAddPreviewProps {
  text: string;
  helpOpen: boolean;
  /** For the "?" button's `aria-controls` */
  helpId: string;
  /** Styles the box around the help and the chips, which is only there while it has something in it */
  className?: string;
}

/**
 * What the typed shortcuts will do, one chip each: "~30m" and "Reminder 30 min before". Read by the same parser that
 * creates the task. The help list goes above the chips while it is open.
 */
export function QuickAddPreview({ text, helpOpen, helpId, className }: QuickAddPreviewProps) {
  useDateTimePrefs(); // times and dates follow the chosen style, so draw again when it changes
  const { categories, lists } = useTaskStore(useShallow((state) => ({ categories: state.categories, lists: state.lists })));
  const parsed = parseQuickAdd(text, { categories, lists });
  const chips = quickAddChips(text, parsed);
  const needsTitle = parsed.needsTitle ? 'Add a title too. On its own, this text becomes the title.' : '';

  // "15:00" is today until 15:00 and tomorrow after it, and a reminder's time can pass while the bar stays open.
  // Drawing again reads the clock again, so the chips keep saying what adding the task now would do.
  const [, checkClock] = useReducer((count: number) => count + 1, 0);
  const followsClock = !!parsed.dueDate;
  useEffect(() => {
    if (!followsClock) return;
    const timer = window.setInterval(checkClock, CLOCK_CHECK_MS);
    return () => window.clearInterval(timer);
  }, [followsClock]);

  const summary = needsTitle || chips.map((chip) => `${chip.typed}: ${chip.result}`).join('. ');
  const [announced, setAnnounced] = useState('');
  useEffect(() => {
    const timer = window.setTimeout(() => setAnnounced(summary), ANNOUNCE_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [summary]);

  return (
    <>
      {/* Always in the page: a live region that appears together with its first message is often not announced */}
      <span role="status" className="sr-only">{announced}</span>
      {(helpOpen || summary) && (
        <div className={cn('flex flex-col gap-3', className)}>
          {/* Where the box has a height limit (the add bar), the help scrolls first and the chips stay in sight */}
          {helpOpen && <QuickAddHelpList id={helpId} className="min-h-[min(7rem,20dvh)] shrink-[99] overflow-y-auto" />}
          {needsTitle && <p className="text-sm text-muted">{needsTitle}</p>}
          {chips.length > 0 && (
            <ul aria-label="What your shortcuts do" className="flex min-h-0 flex-wrap gap-1.5 overflow-y-auto">
              {chips.map((chip, index) => {
                const Icon = chip.warning ? TriangleAlert : ICONS[chip.kind];
                return (
                  <li
                    key={index}
                    className={cn(
                      'inline-flex min-w-0 max-w-full items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs',
                      chip.warning ? 'border-important/40 bg-important/10 text-important' : 'border-line bg-canvas text-ink'
                    )}
                  >
                    <span className={cn('min-w-0 truncate font-medium', !chip.warning && 'text-muted')}>{chip.typed}</span>
                    <Icon size={12} className="flex-shrink-0" aria-hidden="true" />
                    <span className="min-w-0 break-words">{chip.result}</span>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </>
  );
}

/** Everything that can be typed, one row each. Used behind the "?" button and in the keyboard shortcuts window. */
export function QuickAddHelpList({ id, className }: { id?: string; className?: string }) {
  return (
    <dl id={id} className={cn('grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-sm', className)}>
      {QUICK_ADD_HELP.map((row) => (
        <div key={row.typed} className="contents">
          <dt className="font-medium text-ink">{row.typed}</dt>
          <dd className="text-muted">{row.does}</dd>
        </div>
      ))}
    </dl>
  );
}

/** The "?" button that shows and hides the help list with the id `controls` */
export function QuickAddHelpButton({ open, controls, onToggle }: { open: boolean; controls: string; onToggle: () => void }) {
  return (
    <button
      type="button"
      // The cursor stays in the text field, so typing goes on after a look at the help. On a button, letters would be
      // keyboard shortcuts for the selected task.
      onMouseDown={(event) => event.preventDefault()}
      onClick={(event) => {
        event.stopPropagation();
        onToggle();
      }}
      aria-label="What you can type"
      title="What you can type"
      aria-expanded={open}
      aria-controls={open ? controls : undefined}
      className={cn(
        'flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-full border border-line text-sm font-semibold transition-colors hover:bg-hover hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent',
        open ? 'bg-hover text-ink' : 'text-muted'
      )}
    >
      <span aria-hidden="true">?</span>
    </button>
  );
}
