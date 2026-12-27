import { useEffect, useState } from 'react';
import { useSyncStore } from '../stores/syncStore.ts';
import { useDateTimePrefs } from '../stores/dateFormatStore.ts';
import { getSupabase, isPlanRequired } from '../sync/supabaseRemote.ts';
import { readPlanDetails, type PlanDetails } from '../sync/syncPlan.ts';
import { describePlan, type AccountPlan, type PlanText } from '../sync/planText.ts';
import { withTimeout } from '../sync/withTimeout.ts';

const CLIENT_TIMEOUT_MS = 15_000;
/** Coming back to the window asks again, but at most this often */
const MIN_CHECK_INTERVAL_MS = 15_000;
/** A window that stays open and in front asks again this often, so "days left" keeps up with the calendar */
const REPEAT_MS = 60 * 60_000;

async function lookUp(): Promise<PlanDetails> {
  try {
    const client = await withTimeout(getSupabase(), CLIENT_TIMEOUT_MS);
    // Passed as the small shape it needs (matching Supabase's full client type to it is too deep for the compiler)
    return await readPlanDetails({ client: client as unknown as Parameters<typeof readPlanDetails>[0]['client'], online: () => navigator.onLine });
  } catch {
    return { kind: 'unknown' };
  }
}

/**
 * The signed-in account's plan in words. Read when it is shown, when syncing stops or starts for lack of a plan, when the
 * person comes back to the window, and every hour (the Plans page can stay open for days, and a plan can be renewed meanwhile).
 * Use it only where someone is signed in. A late answer after signing out is dropped with the component that asked.
 */
export function useAccountPlan(): { text: PlanText; retry: (() => void) | null } {
  useDateTimePrefs(); // the end date follows the chosen style
  const stopped = useSyncStore((s) => s.phase === 'needs-plan');
  const [attempt, setAttempt] = useState(0);
  const [answer, setAnswer] = useState<{ stopped: boolean; plan: PlanDetails; now: Date; checkFailed: boolean } | null>(null);

  useEffect(() => {
    if (!isPlanRequired) return;
    let dropped = false;
    const askedAt = Date.now();
    void lookUp().then((plan) => {
      if (dropped) return;
      // A check that failed says nothing new: what was known stays on screen, with a line that it may be out of date
      const checkFailed = plan.kind === 'unknown';
      setAnswer((known) => ({ stopped, plan: checkFailed && known?.stopped === stopped ? known.plan : plan, now: new Date(), checkFailed }));
    });
    const comeBack = () => {
      if (document.visibilityState !== 'hidden' && Date.now() - askedAt >= MIN_CHECK_INTERVAL_MS) setAttempt((count) => count + 1);
    };
    const repeat = window.setInterval(comeBack, REPEAT_MS);
    window.addEventListener('focus', comeBack);
    document.addEventListener('visibilitychange', comeBack);
    return () => {
      dropped = true;
      window.clearInterval(repeat);
      window.removeEventListener('focus', comeBack);
      document.removeEventListener('visibilitychange', comeBack);
    };
  }, [stopped, attempt]);

  const current = answer?.stopped === stopped ? answer : null;
  const plan: AccountPlan = isPlanRequired ? current?.plan ?? { kind: 'loading' } : { kind: 'not-needed' };
  const text = describePlan(plan, { stopped, now: current?.now ?? new Date(0) });
  const outdated = !!current?.checkFailed && plan.kind !== 'unknown';
  return {
    text: outdated ? { ...text, line: `${text.line} Could not check for changes just now.` } : text,
    retry: current?.checkFailed ? () => { setAnswer(null); setAttempt((count) => count + 1); } : null,
  };
}
