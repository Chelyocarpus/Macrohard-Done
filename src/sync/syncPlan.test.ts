import { describe, expect, it, vi } from 'vitest';
import { checkPlan, isPlanRefusal, PLAN_UNKNOWN_MESSAGE, type PlanDeps } from './syncPlan.ts';

function deps(answer: () => Promise<{ data: unknown; error: { message?: string } | null }>, over: Partial<PlanDeps> = {}): { deps: PlanDeps; asked: string[] } {
  const asked: string[] = [];
  return { asked, deps: { online: () => true, client: { rpc: (fn) => { asked.push(fn); return answer(); } }, ...over } };
}
const unknown = { kind: 'unknown', message: PLAN_UNKNOWN_MESSAGE };

describe('checkPlan (the server decides)', () => {
  it('true is active, false is none, and the server function is asked (never this device\'s clock)', async () => {
    const yes = deps(async () => ({ data: true, error: null }));
    expect(await checkPlan(yes.deps)).toEqual({ kind: 'active' });
    expect(yes.asked).toEqual(['has_sync_plan']);
    expect(await checkPlan(deps(async () => ({ data: false, error: null })).deps)).toEqual({ kind: 'none' });
  });

  it('a failed, thrown or odd answer is "unknown", never "none" (a paying person is not locked out)', async () => {
    expect(await checkPlan(deps(async () => ({ data: null, error: { message: 'boom' } })).deps)).toEqual(unknown);
    expect(await checkPlan(deps(async () => { throw new TypeError('Failed to fetch'); }).deps)).toEqual(unknown);
    for (const data of [null, undefined, 'false', 0, 1, {}, 'true']) {
      expect(await checkPlan(deps(async () => ({ data, error: null })).deps)).toEqual(unknown);
    }
  });

  it('offline is "unknown" and asks nothing', async () => {
    const ask = vi.fn(async () => ({ data: true, error: null }));
    const { deps: d } = deps(ask, { online: () => false });
    expect(await checkPlan(d)).toEqual(unknown);
    expect(ask).not.toHaveBeenCalled();
  });

  it('a request that never answers ends as "unknown"', async () => {
    vi.useFakeTimers();
    try {
      const { deps: d } = deps(() => new Promise(() => {}), { timeoutMs: 1_000 });
      const pending = checkPlan(d);
      await vi.advanceTimersByTimeAsync(1_001);
      expect(await pending).toEqual(unknown);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('isPlanRefusal', () => {
  it('recognises the server refusing a write for lack of a plan, and nothing else', () => {
    expect(isPlanRefusal('new row violates row-level security policy for table "user_snapshots"')).toBe(true);
    expect(isPlanRefusal('permission denied for table user_snapshots')).toBe(true);
    for (const text of ['Failed to fetch', 'The request timed out.', 'version must increase by exactly 1', '', null, undefined]) expect(isPlanRefusal(text)).toBe(false);
  });
});
