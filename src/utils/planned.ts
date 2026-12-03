import { startOfDay } from 'date-fns';
import type { Task } from '../types/index.ts';
import { normalizeDueTime } from './reminderTime.ts';

type PlanningFields = Pick<Task, 'dueDate' | 'reminder'> & Partial<Pick<Task, 'dueTime'>>;

const validDate = (value: Date | string | undefined): Date | undefined => {
  if (!value) return undefined;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? undefined : date;
};

/**
 * The day a task counts as "planned" for: its due date, or when it has none, its reminder.
 * A task with neither (or with only damaged dates) is not planned. Like in Microsoft To Do, a task
 * that only has "Remind me" set still shows up in Planned.
 */
export function getPlannedDate(task: PlanningFields): Date | undefined {
  return validDate(task.dueDate) ?? validDate(task.reminder);
}

export function isPlanned(task: PlanningFields): boolean {
  return getPlannedDate(task) !== undefined;
}

/**
 * When a task sorts: the start of its due day plus its due time of day (a due date is stored at noon by the date picker
 * and at midnight by other changes, so only the day counts); with no due date, the moment of its reminder. Infinity
 * when it has neither.
 */
function plannedTime(task: PlanningFields): number {
  const due = validDate(task.dueDate);
  if (due) {
    // setHours (not adding minutes) so a 23-hour day (clocks going forward) keeps the time on the right clock face
    const moment = startOfDay(due);
    const minutes = normalizeDueTime(task.dueTime) ?? 0;
    moment.setHours(Math.floor(minutes / 60), minutes % 60, 0, 0);
    return moment.getTime();
  }
  return validDate(task.reminder)?.getTime() ?? Infinity;
}

/**
 * Orders tasks by their planned date (see getPlannedDate), earliest first. Returns a sorted copy.
 * Tasks due on the same day go by their due time (one with no time first). Other ties keep the store's order (the
 * sort is stable), so rows don't jump around between renders.
 */
export function sortByPlannedDate<T extends PlanningFields>(tasks: T[]): T[] {
  return tasks
    .map((task, index) => ({ task, index, time: plannedTime(task) }))
    .sort((a, b) => (a.time === b.time ? a.index - b.index : a.time < b.time ? -1 : 1))
    .map((entry) => entry.task);
}
