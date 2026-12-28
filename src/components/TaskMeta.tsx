import type { ReactNode } from 'react';
import { TriangleAlert, Bell, Calendar, ChevronDown, FileText, Repeat } from 'lucide-react';
import { isToday, isTomorrow } from 'date-fns';
import type { Category, RowDensity, SubTask, Task, TaskList } from '../types/index.ts';
import { formatLongDate, formatLongDateTime, isOverdue } from '../utils/dateUtils.ts';
import { useDateTimePrefs } from '../stores/dateFormatStore.ts';
import { dueLabel, noteExcerpt, reminderLabel, repeatLabel, splitTags, stepSegments } from '../utils/taskMeta.ts';
import { effectiveReminder, hasReminder } from '../utils/reminderTime.ts';
import { useUiStore } from '../stores/uiStore.ts';
import { useTaskStore } from '../stores/taskStore.ts';
import { cn } from '../utils/cn.ts';
import { CategoryBadge } from './CategoryBadge.tsx';

/**
 * What a row shows besides its title. Each density shows a different amount, not only more or less space:
 *   Minimal      TaskDue: the due date (without one, the reminder), beside the title; in Search also the list
 *                (TaskListLink). Everything else is in the details panel.
 *   Compact      TaskMeta: every detail on one line, which wraps when it does not fit.
 *   Comfortable  TaskDescription (two lines of the note), then TaskMeta on up to three lines: when, the next open
 *                step, and the tags with the list.
 * A completed task shows only its title and its list (TaskListLink), in every density.
 * Empty parts are left out, so a task with no details is just its title. Colour only where it means something:
 * overdue red, today in the accent; everything else stays muted.
 */

type DetailedDensity = Exclude<RowDensity, 'minimal'>;

const MAX_TAGS: Record<DetailedDensity, number> = { compact: 2, comfortable: 3 };

/** An icon and its words, side by side, never broken over two lines (except in a very narrow minimal row, see .task-line in index.css) */
const ITEM = 'inline-flex items-center gap-1 whitespace-nowrap';

const isLate = ({ dueDate, completed }: Pick<Task, 'dueDate' | 'completed'>) => !!dueDate && !completed && isOverdue(dueDate);

/** The icon and words of a due date. "Overdue" and its warning icon are always there, so nothing rests on colour alone. */
function DueWords({ task, overdue }: { task: Task; overdue: boolean }) {
  if (!task.dueDate) return null;
  const Icon = overdue ? TriangleAlert : Calendar;
  return (
    <>
      <Icon size={12} className="flex-shrink-0" aria-hidden="true" />
      {dueLabel(task.dueDate, overdue, task.dueTime)}
    </>
  );
}

/** A task's reminder: a bell and "Remind at 4:00 PM" */
function Reminder({ task, className }: { task: Task; className?: string }) {
  const reminderAt = effectiveReminder(task); // undefined when a "remind before" has no due time to count from
  return (
    <span className={cn(ITEM, className)} title={reminderAt ? `Reminder: ${formatLongDateTime(reminderAt)}` : 'Reminder: set a due time to use it'}>
      <Bell size={12} className="flex-shrink-0" aria-hidden="true" />
      {reminderLabel(task)}
    </span>
  );
}

/**
 * Minimal rows: the due date as plain text, for the end of the title's line. A task without one shows its reminder, which
 * is also what puts it in Planned (see getPlannedDate). Renders nothing when there is neither.
 */
export function TaskDue({ task }: { task: Task }) {
  useDateTimePrefs(); // dates here follow the chosen style, so draw again when it changes
  const { completed, dueDate } = task;
  if (!dueDate) return hasReminder(task) ? <Reminder task={task} className="flex-shrink-0 text-xs leading-5 text-muted" /> : null;
  const overdue = isLate(task);
  return (
    <span
      className={cn(
        ITEM, 'flex-shrink-0 text-xs leading-5',
        overdue ? 'font-medium text-overdue' : !completed && isToday(dueDate) ? 'text-accent' : 'text-muted'
      )}
      title={`Due date: ${formatLongDate(dueDate)}`}
    >
      <DueWords task={task} overdue={overdue} />
    </span>
  );
}

/**
 * Comfortable rows: the note as a description under the title, like a subheader: smaller, muted, cut to two lines,
 * with the Markdown marks left out. The whole note is in the details panel and in the tooltip. Renders nothing for
 * an empty note.
 */
export function TaskDescription({ task }: { task: Pick<Task, 'notes'> }) {
  const text = noteExcerpt(task.notes);
  if (!text) return null;
  return (
    <p
      className="mt-0.5 line-clamp-2 text-xs leading-[1.35] text-muted"
      title={task.notes}
    >
      <span className="sr-only">Note: </span>
      {text}
    </p>
  );
}

/** Opens a task's list, as the sidebar does (the default "Tasks" list is the "all" view) and clears any tag filter */
function openList(list: TaskList) {
  useUiStore.getState().setTagFilter(null);
  const { setView } = useTaskStore.getState();
  if (list.isSystem) setView('all');
  else setView('list', list.id);
}

/** The task's list, as a link that opens it: a small dot in the list's colour (when it has one), its emoji and its name */
export function TaskListLink({ list, emoji, className }: { list: TaskList; emoji?: string; className?: string }) {
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        openList(list);
      }}
      title={`Open the list ${list.name}`}
      aria-label={`Open list: ${list.name}`}
      className={cn(
        // The room around the words for the hover tint is taken back outside, so they line up with the other details
        '-mx-1.5 inline-flex min-w-0 max-w-full items-center gap-1 rounded-md px-1.5 text-xs leading-5 text-muted transition-colors',
        'hover:bg-ink/[0.06] hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-0',
        className
      )}
    >
      {list.color && <span aria-hidden="true" className="h-1.5 w-1.5 flex-shrink-0 rounded-full" style={{ backgroundColor: list.color }} />}
      {emoji && <span aria-hidden="true">{emoji}</span>}
      <span className="truncate">{list.name}</span>
    </button>
  );
}

/**
 * Comfortable rows: the first open step, with a circle that ticks it, so a task can be worked through from the list.
 * Pitfalls guarded against: after a tick the next step takes this one's place, under the pointer and with the focus, so
 * one action could tick several steps.
 * - The second half of a double click: only the first click of a series counts (`detail` is 0 for the keyboard).
 * - Enter held down, which clicks again and again: a repeated key press does nothing.
 */
function NextStep({ step, onTick }: { step: SubTask; onTick: (viaKeyboard: boolean) => void }) {
  return (
    <span className="inline-flex min-w-0 max-w-full items-center gap-1.5">
      <button
        type="button"
        aria-label={`Mark step "${step.title}" as done`}
        onClick={(e) => {
          e.stopPropagation();
          if (e.detail > 1) return;
          onTick(e.detail === 0);
        }}
        onKeyDown={(e) => {
          if (e.repeat && e.key === 'Enter') e.preventDefault();
        }}
        // A 16px circle in a 24px button (44px on a touch screen); the margins take the extra room back
        className="group/step -m-1 flex-shrink-0 rounded-full p-1 focus-visible:outline-2 focus-visible:outline-offset-0 [@media(pointer:coarse)]:-m-3.5 [@media(pointer:coarse)]:p-3.5"
      >
        <span aria-hidden="true" className="block h-4 w-4 rounded-full border-2 border-muted transition-colors group-hover/step:border-done" />
      </button>
      <span className="truncate" title={step.title}>Next: {step.title}</span>
    </span>
  );
}

interface TaskMetaProps {
  task: Task;
  density: DetailedDensity;
  list?: TaskList;
  listEmoji?: string;
  showList: boolean;
  categories: readonly Category[];
  stepsOpen: boolean;
  onToggleSteps: () => void;
  onTickStep: (stepId: string, viaKeyboard: boolean) => void;
}

/** The details under the title in compact and comfortable rows (see the top of this file). Renders nothing when there are none. */
export function TaskMeta({ task, density, list, listEmoji, showList, categories, stepsOpen, onToggleSteps, onTickStep }: TaskMetaProps) {
  useDateTimePrefs(); // dates here follow the chosen style, so draw again when it changes
  const { completed, dueDate, steps } = task;
  const comfortable = density === 'comfortable';

  // When: the due date is the only one with a filled pill, so a time next to it is never taken for the due time;
  // reminder and repeat are an icon and a word that says what they are ("Remind at 4:00 PM", "Weekly").
  // The tint sits on a solid canvas colour, so the text keeps its contrast on a selected or hovered row behind it.
  const when: ReactNode[] = [];
  if (dueDate) {
    const overdue = isLate(task);
    const tone = completed ? 'from-ink/[0.06] to-ink/[0.06] text-muted'
      : overdue ? 'from-overdue/10 to-overdue/10 text-overdue font-medium'
      : isToday(dueDate) ? 'from-accent/10 to-accent/10 text-accent'
      : isTomorrow(dueDate) ? 'from-ink/[0.06] to-ink/[0.06] text-ink'
      : 'from-ink/[0.06] to-ink/[0.06] text-muted';
    when.push(
      <span key="due" className={cn(ITEM, 'rounded-full bg-canvas bg-gradient-to-b pl-1.5 pr-2', tone)} title={`Due date: ${formatLongDate(dueDate)}`}>
        <DueWords task={task} overdue={overdue} />
      </span>
    );
  }
  if (hasReminder(task)) when.push(<Reminder key="reminder" task={task} />);
  const repeat = repeatLabel(task);
  if (repeat) {
    when.push(
      <span key="repeat" className={ITEM} title={`Repeats: ${repeatLabel(task, true)}`}>
        <Repeat size={12} className="flex-shrink-0" aria-hidden="true" />
        <span className="sr-only">Repeats </span>
        {repeat}
      </span>
    );
  }

  // Progress: how many steps are done (opens them all below), and in comfortable rows the next one
  const progress: ReactNode[] = [];
  if (steps.length > 0) {
    const stepsDone = steps.filter((step) => step.completed).length;
    const { segments, filled } = stepSegments(stepsDone, steps.length);
    const nextStep = comfortable && !completed && !stepsOpen ? steps.find((step) => !step.completed) : undefined;
    if (nextStep) progress.push(<NextStep key="next" step={nextStep} onTick={(viaKeyboard) => onTickStep(nextStep.id, viaKeyboard)} />);
    progress.push(
      <button
        key="steps"
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          // Once the last step is ticked this button moves to where its circle was: the second half of a double click there is not meant for it
          if (e.detail > 1) return;
          onToggleSteps();
        }}
        aria-expanded={stepsOpen}
        title={`${stepsDone} of ${steps.length} steps done`}
        className={cn('inline-flex items-center gap-1.5 whitespace-nowrap rounded transition-colors hover:text-ink', stepsDone === steps.length && 'text-done hover:text-done')}
      >
        <span className="inline-flex gap-0.5" aria-hidden="true">
          {/* A see-through grey, not `line`: that is also the colour of a selected row, where the open steps would vanish */}
          {Array.from({ length: segments }, (_, index) => (
            <i key={index} className={cn('h-1 w-2 rounded-full', index < filled ? 'bg-done' : 'bg-muted/40')} />
          ))}
        </span>
        <span>
          {stepsDone} of {steps.length}
          <span className="sr-only"> steps</span>
          <span className={comfortable ? undefined : 'sr-only'}> done</span>
        </span>
        <ChevronDown size={12} className={cn('flex-shrink-0 transition-transform', stepsOpen && 'rotate-180')} aria-hidden="true" />
      </button>
    );
  }

  // The note itself is shown in comfortable rows (TaskDescription); a compact row only says that there is one
  const note = !comfortable && noteExcerpt(task.notes) !== '' ? (
    <span key="note" className={ITEM} title={task.notes}>
      <FileText size={12} className="flex-shrink-0" aria-hidden="true" />
      Note
    </span>
  ) : null;

  // Where: the tags (a click shows only the tasks with that tag) and, in views that mix lists, the task's list
  const { shown, hidden } = splitTags(task.categoryIds, categories, MAX_TAGS[density]);
  const tags: ReactNode[] = shown.map((category) => (
    <CategoryBadge key={category.id} category={category} size="sm" onClick={() => useUiStore.getState().setTagFilter(category.id)} />
  ));
  if (hidden.length > 0) {
    tags.push(
      <span
        key="more-tags"
        className="inline-flex items-center rounded-full border border-line px-2 py-0.5 text-xs font-medium text-muted"
        title={hidden.map((category) => `#${category.name}`).join(', ')}
      >
        +{hidden.length}
        <span className="sr-only"> more tags: {hidden.map((category) => category.name).join(', ')}</span>
      </span>
    );
  }
  const where = showList && list ? <TaskListLink key="list" list={list} emoji={listEmoji} /> : null;

  const lines: ReactNode[][] = (comfortable ? [when, progress, tags] : [[...when, ...progress, note, ...tags]])
    .map((line) => line.filter(Boolean))
    .filter((line) => line.length > 0);
  // The list goes with the tags; without tags it joins the first line, so its name takes a line only when it is all there is
  if (where) {
    const target = comfortable && tags.length === 0 ? lines[0] : lines[lines.length - 1];
    if (target) target.push(where);
    else lines.push([where]);
  }
  if (lines.length === 0) return null;

  return (
    <div className="mt-1 space-y-1 text-xs leading-5 text-muted">
      {lines.map((line, index) => (
        <div
          key={index}
          // On a touch screen the line with the next step is as tall as the circle's tap area, so that does not cover the tags
          className={cn('flex flex-wrap items-center gap-x-3 gap-y-1', comfortable && line[0] === progress[0] && '[@media(pointer:coarse)]:min-h-11')}
        >
          {line}
        </div>
      ))}
    </div>
  );
}
