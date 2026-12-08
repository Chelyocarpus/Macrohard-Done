import { withTimeout } from './withTimeout.ts';

/**
 * The monthly sync plan, as the app sees it. Only the hosted copy of the app asks for one (`isPlanRequired` in
 * supabaseRemote.ts); a person's own Supabase server never does. The real gate is the server (supabase/optional/hosted-plan.sql
 * makes the sync table refuse people with no plan); this check only lets the app say so plainly instead of showing a sync error.
 */
export type PlanStatus =
  | { kind: 'active'; until: string }
  | { kind: 'none' }
  | { kind: 'unknown'; message: string };

interface PlanClient {
  from(table: string): {
    select(columns: string): {
      eq(column: string, value: string): {
        maybeSingle(): PromiseLike<{ data: { current_period_end?: unknown } | null; error: { message?: string } | null }>;
      };
    };
  };
}

export interface PlanDeps {
  client: PlanClient;
  userId: string;
  now: () => number;
  online: () => boolean;
  timeoutMs?: number;
}

export const PLAN_TABLE = 'sync_plans';
export const PLAN_TIMEOUT_MS = 15_000;
export const PLAN_UNKNOWN_MESSAGE = 'Could not check your sync plan. Syncing will be tried anyway; if you have no plan, it will say so.';

/**
 * Looks up whether this account has a current plan.
 *
 * Robustness / pitfalls guarded against:
 * - A lookup that fails, throws, hangs (`withTimeout`) or returns an odd date is "unknown", never "no plan": a person who
 *   paid is not locked out by a flaky network or a bad row. "Unknown" lets sync start, and the server (the real gate) decides.
 * - "No plan" is reported only for a successful answer that has no row, or a period that has ended: the one case that is certain.
 * - Offline is "unknown" before any request (the same answer, without waiting for a timeout).
 * - Read-only: nothing is changed, so a retry is always safe. The period end is compared with this device's clock, which can be
 *   wrong; that can only make the message wrong, never let anyone in or out, because the server checks with its own clock.
 */
export async function checkPlan(deps: PlanDeps): Promise<PlanStatus> {
  if (!deps.online()) return { kind: 'unknown', message: PLAN_UNKNOWN_MESSAGE };
  try {
    const { data, error } = await withTimeout(
      Promise.resolve(deps.client.from(PLAN_TABLE).select('current_period_end').eq('user_id', deps.userId).maybeSingle()),
      deps.timeoutMs ?? PLAN_TIMEOUT_MS,
    );
    if (error) return { kind: 'unknown', message: PLAN_UNKNOWN_MESSAGE };
    if (!data) return { kind: 'none' };
    const raw = data.current_period_end;
    const end = typeof raw === 'string' ? Date.parse(raw) : NaN;
    if (Number.isNaN(end)) return { kind: 'unknown', message: PLAN_UNKNOWN_MESSAGE };
    return end > deps.now() ? { kind: 'active', until: new Date(end).toISOString() } : { kind: 'none' };
  } catch {
    return { kind: 'unknown', message: PLAN_UNKNOWN_MESSAGE };
  }
}
