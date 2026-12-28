import { isSameDay } from 'date-fns';
import type { Task } from '../types/index.ts';

/**
 * Who is in My Day, in one place: a task the person added (`myDay`), and every task due today, which is there by itself.
 * The second kind cannot be taken out with the sun button, so everything that offers "Add to My Day" or "Remove from My
 * Day" asks here first and says why instead of offering something that would change nothing on screen.
 */
export const isDueToday = (task: Pick<Task, 'dueDate'>, now: Date = new Date()): boolean =>
  !!task.dueDate && isSameDay(task.dueDate, now);

export const isInMyDay = (task: Pick<Task, 'myDay' | 'dueDate'>, now: Date = new Date()): boolean =>
  task.myDay || isDueToday(task, now);

/** What the sun button does, or for a task due today why it does nothing */
export function myDayLabel(task: Pick<Task, 'myDay' | 'dueDate'>, now: Date = new Date()): string {
  if (isDueToday(task, now)) return 'In My Day: due today';
  return task.myDay ? 'Remove from My Day' : 'Add to My Day';
}

/**
 * The same for several selected tasks. Taking them out leaves the ones due today where they are, so the label does not
 * promise to remove those too.
 */
export function bulkMyDayLabel(tasks: readonly Pick<Task, 'myDay' | 'dueDate'>[], now: Date = new Date()): string {
  if (tasks.length === 0 || !tasks.every((task) => isInMyDay(task, now))) return 'Add the selected tasks to My Day';
  if (tasks.every((task) => isDueToday(task, now))) return 'In My Day: all due today';
  return tasks.some((task) => isDueToday(task, now))
    ? 'Remove the selected tasks that are not due today from My Day'
    : 'Remove the selected tasks from My Day';
}

/** The message when someone still tries (the M key, a swipe, a tap): a title and a line under it */
export const DUE_TODAY_NOTE = ['Already in My Day', 'Tasks due today are always in My Day.'] as const;
