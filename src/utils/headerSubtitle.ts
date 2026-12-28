/**
 * The quiet line under a page title: today's date in My Day (with how many of today's tasks are done, once there are
 * any), how many tasks are open in the other task pages, and nothing in Search, Settings and Plans (they are not lists of tasks).
 */
import { isPageView } from './routes.ts';

// English on purpose: the app's words are English, so a German browser must not show "Mittwoch, 25. November" under them
export interface DayProgress {
  done: number;
  total: number;
}

/** True for a count that can be shown: whole numbers, done never above total, at least one task */
export function isValidProgress(progress: DayProgress | undefined): progress is DayProgress {
  return (
    !!progress &&
    Number.isInteger(progress.done) &&
    Number.isInteger(progress.total) &&
    progress.total > 0 &&
    progress.done >= 0 &&
    progress.done <= progress.total
  );
}

export function headerSubtitle(view: string, openCount: number, now: Date = new Date(), progress?: DayProgress): string | undefined {
  if (view === 'search' || isPageView(view)) return undefined;
  if (view === 'my-day') {
    const date = now.toLocaleDateString('en-US', { weekday: 'long', day: 'numeric', month: 'long' });
    if (!isValidProgress(progress)) return date;
    return `${date} · ${progress.done === progress.total ? `All ${progress.total} done` : `${progress.done} of ${progress.total} done`}`;
  }
  if (!Number.isFinite(openCount) || openCount < 0) return undefined;
  if (openCount === 0) return 'Nothing to do';
  return openCount === 1 ? '1 open task' : `${openCount} open tasks`;
}
