import { withTimeout } from './withTimeout.ts';

/**
 * The monthly sync plan, as the app sees it. Only the hosted copy of the app asks for one (`isPlanRequired` in
 * supabaseRemote.ts); a person's own Supabase server never does. The real gate is the server (supabase/optional/hosted-plan.sql
 * makes the sync table refuse people with no plan); this check only lets the app say so plainly instead of showing a sync error.
 */
export type PlanStatus =
  | { kind: 'active' }
  | { kind: 'none' }
  | { kind: 'unknown'; message: string };

interface PlanClient {
  rpc(fn: string): PromiseLike<{ data: unknown; error: { message?: string } | null }>;
}

export interface PlanDeps {
  client: PlanClient;
  online: () => boolean;
  timeoutMs?: number;
}

export const PLAN_FUNCTION = 'has_sync_plan';
export const PLAN_TIMEOUT_MS = 15_000;
export const PLAN_UNKNOWN_MESSAGE = 'Could not check your sync plan. Syncing will be tried anyway; if you have no plan, it will say so.';

/**
 * Asks the SERVER whether this account has a current plan (`has_sync_plan()`, the same test its row-level security uses), so
 * the server's clock decides and the app can never disagree with what the server will accept.
 *
 * Robustness / pitfalls guarded against:
 * - A lookup that fails, throws, hangs (`withTimeout`) or answers with anything but true/false is "unknown", never "no plan":
 *   a person who paid is not locked out by a flaky network. "Unknown" lets sync start, and the server (the real gate) decides;
 *   a write it refuses is then shown as the plan message (`isPlanRefusal`).
 * - "No plan" is reported only for a successful answer of exactly `false`: the one case that is certain.
 * - Offline is "unknown" before any request (the same answer, without waiting for a timeout).
 * - Read-only: nothing is changed, so a retry is always safe. This device's clock is not used at all.
 */
export async function checkPlan(deps: PlanDeps): Promise<PlanStatus> {
  if (!deps.online()) return { kind: 'unknown', message: PLAN_UNKNOWN_MESSAGE };
  try {
    const { data, error } = await withTimeout(Promise.resolve(deps.client.rpc(PLAN_FUNCTION)), deps.timeoutMs ?? PLAN_TIMEOUT_MS);
    if (error) return { kind: 'unknown', message: PLAN_UNKNOWN_MESSAGE };
    if (data === true) return { kind: 'active' };
    if (data === false) return { kind: 'none' };
    return { kind: 'unknown', message: PLAN_UNKNOWN_MESSAGE };
  } catch {
    return { kind: 'unknown', message: PLAN_UNKNOWN_MESSAGE };
  }
}

/** What the account window says about the plan. For showing only: whether anything syncs is decided by the server (`checkPlan`). */
export type PlanDetails =
  /** A plan with an end, which may have passed */
  | { kind: 'dated'; endsAt: Date; freeMonth: boolean }
  /** A plan that never ends */
  | { kind: 'endless' }
  /** The account has never had one */
  | { kind: 'none' }
  | { kind: 'unknown' };

interface PlanTableClient {
  from(table: string): { select(columns: string): { maybeSingle(): PromiseLike<{ data: unknown; error: { message?: string } | null }> } };
}

/**
 * Reads the signed-in account's own row of `sync_plans` (the server's row rules let nobody see another one).
 *
 * Robustness / pitfalls guarded against:
 * - A lookup that fails, throws, hangs or answers with something unreadable is "unknown", never "none": nobody is told they
 *   have no plan because of a flaky network.
 * - A server set up before `is_free_month` existed: all columns are asked for (`*`), because naming a missing one would fail the
 *   whole request. Without it the plan is shown under its general name.
 * - Read-only, so asking again is always safe.
 */
export async function readPlanDetails(deps: { client: PlanTableClient; online: () => boolean; timeoutMs?: number }): Promise<PlanDetails> {
  if (!deps.online()) return { kind: 'unknown' };
  try {
    const { data, error } = await withTimeout(Promise.resolve(deps.client.from('sync_plans').select('*').maybeSingle()), deps.timeoutMs ?? PLAN_TIMEOUT_MS);
    if (error || data === undefined) return { kind: 'unknown' };
    if (data === null) return { kind: 'none' };
    const row = data as { current_period_end?: unknown; is_free_month?: unknown };
    if (row.current_period_end === 'infinity') return { kind: 'endless' };
    // Postgres writes up to six decimals of a second; browsers only have to read exactly three
    const endsAt = new Date(typeof row.current_period_end === 'string' ? row.current_period_end.replace(/\.(\d+)/, (_, digits: string) => `.${digits.slice(0, 3).padEnd(3, '0')}`) : NaN);
    return Number.isNaN(endsAt.getTime()) ? { kind: 'unknown' } : { kind: 'dated', endsAt, freeMonth: row.is_free_month === true };
  } catch {
    return { kind: 'unknown' };
  }
}

/** Something in the account was not changed because the account has no plan now: the server hides its rows, also from a delete */
export class NoPlanError extends Error {
  constructor() {
    super('your account has no sync plan now');
    this.name = 'NoPlanError';
  }
}

/** True when a sync error is the server refusing the write for lack of a plan (row-level security), not a network problem */
export function isPlanRefusal(message: string | null | undefined): boolean {
  return typeof message === 'string' && /row-level security|permission denied for (table|relation)/i.test(message);
}
