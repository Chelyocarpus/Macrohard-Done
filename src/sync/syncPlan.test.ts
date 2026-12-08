import { describe, expect, it, vi } from 'vitest';
import { checkPlan, PLAN_UNKNOWN_MESSAGE, type PlanDeps } from './syncPlan.ts';

const NOW = Date.parse('2026-12-08T12:00:00Z');

function deps(answer: () => Promise<{ data: { current_period_end?: unknown } | null; error: { message?: string } | null }>, over: Partial<PlanDeps> = {}): { deps: PlanDeps; seen: string[] } {
  const seen: string[] = [];
  return {
    seen,
    deps: {
      userId: 'user-1',
      now: () => NOW,
      online: () => true,
      client: { from: (table) => ({ select: (columns) => ({ eq: (column, value) => { seen.push(`${table}.${columns}.${column}=${value}`); return { maybeSingle: answer }; } }) }) },
      ...over,
    },
  };
}

describe('checkPlan', () => {
  it('a period that has not ended is active, and only this account is asked about', async () => {
    const { deps: d, seen } = deps(async () => ({ data: { current_period_end: '2026-12-20T00:00:00Z' }, error: null }));
    expect(await checkPlan(d)).toEqual({ kind: 'active', until: '2026-12-20T00:00:00.000Z' });
    expect(seen).toEqual(['sync_plans.current_period_end.user_id=user-1']);
  });

  it('no row, or a period that ended, is "none"', async () => {
    expect(await checkPlan(deps(async () => ({ data: null, error: null })).deps)).toEqual({ kind: 'none' });
    expect(await checkPlan(deps(async () => ({ data: { current_period_end: '2026-12-01T00:00:00Z' }, error: null })).deps)).toEqual({ kind: 'none' });
    expect(await checkPlan(deps(async () => ({ data: { current_period_end: '2026-12-08T12:00:00Z' }, error: null })).deps)).toEqual({ kind: 'none' }); // ends exactly now
  });

  it('a failed, thrown or malformed answer is "unknown", never "none" (a paying person is not locked out)', async () => {
    const unknown = { kind: 'unknown', message: PLAN_UNKNOWN_MESSAGE };
    expect(await checkPlan(deps(async () => ({ data: null, error: { message: 'boom' } })).deps)).toEqual(unknown);
    expect(await checkPlan(deps(async () => { throw new TypeError('Failed to fetch'); }).deps)).toEqual(unknown);
    expect(await checkPlan(deps(async () => ({ data: { current_period_end: 'not a date' }, error: null })).deps)).toEqual(unknown);
    expect(await checkPlan(deps(async () => ({ data: { current_period_end: 12345 }, error: null })).deps)).toEqual(unknown);
    expect(await checkPlan(deps(async () => ({ data: {}, error: null })).deps)).toEqual(unknown);
  });

  it('offline is "unknown" and asks nothing', async () => {
    const ask = vi.fn(async () => ({ data: null, error: null }));
    const { deps: d } = deps(ask, { online: () => false });
    expect(await checkPlan(d)).toEqual({ kind: 'unknown', message: PLAN_UNKNOWN_MESSAGE });
    expect(ask).not.toHaveBeenCalled();
  });

  it('a request that never answers ends as "unknown"', async () => {
    vi.useFakeTimers();
    try {
      const { deps: d } = deps(() => new Promise(() => {}), { timeoutMs: 1_000 });
      const pending = checkPlan(d);
      await vi.advanceTimersByTimeAsync(1_001);
      expect(await pending).toEqual({ kind: 'unknown', message: PLAN_UNKNOWN_MESSAGE });
    } finally {
      vi.useRealTimers();
    }
  });
});
