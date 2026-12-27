import { differenceInCalendarDays } from 'date-fns';
import { formatFullDate } from '../utils/dateUtils.ts';
import type { PlanDetails } from './syncPlan.ts';

/** `not-needed`: this copy of the app syncs without a plan */
export type AccountPlan = PlanDetails | { kind: 'loading' } | { kind: 'not-needed' };

export interface PlanText {
  title: string;
  /** The one line that matters: until when, or since when not */
  line: string;
  /** What happens next, or null when there is nothing to add */
  more: string | null;
  /** The plan ends within a week */
  endsSoon: boolean;
  /** True when there is no plan, or it has ended */
  over: boolean;
  /** False while the plan is being looked up, and when that failed */
  known: boolean;
}

const SOON_DAYS = 7;
const KEEPS_WORKING = 'Your tasks stay on this device and the app keeps working.';

/** "31 days left", "ends today" */
function timeLeft(days: number): string {
  return days === 0 ? ' (ends today)' : ` (${days} ${days === 1 ? 'day' : 'days'} left)`;
}

/**
 * The plan in plain words. `stopped` is the server's answer that the account has no current plan, and only that makes a plan
 * "ended". This device's clock counts the days left. Where that clock and the server's answer disagree (a clock that is wrong, or
 * a plan that changed since the last check), the text names the end date only, which is true either way.
 */
export function describePlan(plan: AccountPlan, { stopped, now }: { stopped: boolean; now: Date }): PlanText {
  const text = (title: string, line: string, more: string | null = null, endsSoon = false): PlanText => ({ title, line, more, endsSoon, over: false, known: plan.kind !== 'loading' && plan.kind !== 'unknown' });
  switch (plan.kind) {
    case 'loading': return text('Your plan', 'Checking…');
    case 'unknown': return text('Your plan', 'Could not check your plan right now.');
    case 'not-needed': return text('No plan needed', 'Syncing is free in this copy of the app.');
    case 'none': return { ...text('No plan', 'The app is free to use without one. Only syncing needs a plan.'), over: true };
    case 'endless': return text('Sync plan', 'It has no end date.', stopped ? 'Press Check again to start syncing.' : null);
    case 'dated': {
      const name = plan.freeMonth ? 'Free month' : 'Sync plan';
      const date = formatFullDate(plan.endsAt);
      const endDate = `The end date is ${date}.`;
      if (stopped) {
        // A plan added since the last check is not over: the person only has to press the button below
        return plan.endsAt > now ? text(name, endDate, 'Press Check again to see if you can sync now.') : { ...text(`${name} ended`, `It ended on ${date}.`), over: true };
      }
      const days = differenceInCalendarDays(plan.endsAt, now);
      const line = days < 0 ? endDate : `${plan.freeMonth ? 'Syncing is free until' : 'Runs until'} ${date}${timeLeft(days)}.`;
      const next = plan.freeMonth ? 'After that, syncing needs a monthly plan.' : 'Syncing stops then, unless the plan is renewed.';
      return text(name, line, days < 0 ? KEEPS_WORKING : `${next} ${KEEPS_WORKING}`, days >= 0 && days <= SOON_DAYS);
    }
  }
}
