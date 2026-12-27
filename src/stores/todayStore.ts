import { addDays, startOfDay } from 'date-fns';
import { create } from 'zustand';

/**
 * Which day it is, as the page shows it (local midnight, in milliseconds). "Due Today", the My Day page and its count are
 * worked out from the clock while drawing, so without this they would keep showing yesterday when the page stays open past
 * midnight. A component that draws something from today's date calls `useToday()`, and so draws again on the new day.
 * taskStore.ts notices the new day. Nothing here is saved, and no task is touched.
 */
interface TodayState {
  today: number;
}

const dayStart = (now: Date = new Date()): number => startOfDay(now).getTime();

export const useTodayStore = create<TodayState>()(() => ({ today: dayStart() }));

/** Today's date (local midnight, in milliseconds). Call it in a component that draws from today's date. */
export const useToday = (): number => useTodayStore((state) => state.today);

/** True when the clock has reached another day than the one the page shows (also after a change of time zone) */
export const isNewDay = (now: Date = new Date()): boolean => dayStart(now) !== useTodayStore.getState().today;

/** Shows the day the clock says */
export const showToday = (now: Date = new Date()): void => useTodayStore.setState({ today: dayStart(now) });

/**
 * How long until the next local midnight, also on a day of 23 or 25 hours. At least a second, so a timer that goes off a
 * moment early or a clock that is set back can not make it run again and again without a pause.
 */
export const msUntilTomorrow = (now: Date = new Date()): number =>
  Math.max(1000, startOfDay(addDays(now, 1)).getTime() - now.getTime());
