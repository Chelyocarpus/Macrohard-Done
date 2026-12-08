import type { ReactNode } from 'react';
import { Calendar, CheckSquare, Star, Sun, Tag, type LucideIcon } from 'lucide-react';

interface EmptyViewMessageProps {
  view: string;
  /** Name of the tag that is filtering the page, when one is */
  tagName?: string;
  /** The page header's own icon or emoji (a list or tag can have its own). Without it the page's standard icon is used. */
  glyph?: ReactNode;
}

const kbd = <kbd className="px-2 py-1 bg-hover rounded text-xs font-mono">N</kbd>;

/**
 * What the page says when it has no tasks. The smart pages (My Day, Important, Planned) say what they are for and
 * how a task gets into them, because their names alone don't: nobody can guess what "My Day" is.
 */
export function EmptyViewMessage({ view, tagName, glyph }: EmptyViewMessageProps) {
  let title = 'No tasks yet';
  let body: ReactNode = <>Use the "Add a task" bar below or press {kbd} to create your first task</>;
  // The page's own icon (the one in the sidebar and the page header), so an empty page is still recognisably that page
  let Icon: LucideIcon = CheckSquare;

  if (tagName) {
    Icon = Tag;
    title = `Nothing tagged #${tagName} here`;
    body = 'Clear the filter above to see the other tasks in this view.';
  } else if (view === 'my-day') {
    Icon = Sun;
    title = 'Your plan for today';
    body = (
      <>
        My Day is a short list of what you want to get done today. Tasks due today show up here by themselves.
        To add any other task, tap its <Sun size={14} className="inline -mt-0.5" aria-hidden="true" /> sun button, or type one below.
        Tomorrow it starts empty again.
      </>
    );
  } else if (view === 'important') {
    Icon = Star;
    title = 'No important tasks';
    body = (
      <>
        Tap the <Star size={14} className="inline -mt-0.5" aria-hidden="true" /> star on a task to mark it important and it appears here.
      </>
    );
  } else if (view === 'planned') {
    Icon = Calendar;
    title = 'Nothing planned';
    body = 'Tasks with a due date or a reminder appear here, sorted by when they are due. Type a day at the end of a task, like "Call Mom tomorrow", to set one.';
  }

  return (
    <div className="flex flex-col items-center justify-center min-h-48 py-12 text-muted">
      <div className="flex max-w-md flex-col items-center px-4 text-center">
        {/* The same tinted tile as the page header, in the list's or tag's colour (the accent when it has none) */}
        <span aria-hidden="true" className="mb-4 flex h-12 w-12 items-center justify-center rounded-xl bg-list/[0.14] text-2xl leading-none text-list-text">
          {glyph ?? <Icon size={24} />}
        </span>
        <h3 className="mb-2 text-xl font-medium text-ink">{title}</h3>
        <p className="text-sm">{body}</p>
      </div>
    </div>
  );
}
