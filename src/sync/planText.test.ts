import { describe, expect, it, vi } from 'vitest';
import { describePlan, type AccountPlan } from './planText.ts';

vi.mock('../stores/dateFormatStore.ts', () => ({ currentDateTimePrefs: () => ({ dateFormat: 'iso', timeFormat: '24h' }) }));

const now = new Date(2026, 11, 27, 12);
const dated = (endsAt: Date, freeMonth = true): AccountPlan => ({ kind: 'dated', endsAt, freeMonth });
const running = (plan: AccountPlan) => describePlan(plan, { stopped: false, now });
const stopped = (plan: AccountPlan) => describePlan(plan, { stopped: true, now });

describe('describePlan', () => {
  it('a free month says until when, what is left, and what happens then', () => {
    const text = running(dated(new Date(2027, 0, 27, 12)));
    expect(text.title).toBe('Free month');
    expect(text.line).toMatch(/^Syncing is free until .*2027.* \(31 days left\)\.$/);
    expect(text.more).toMatch(/needs a monthly plan\. Your tasks stay on this device/);
    expect(text.endsSoon).toBe(false);
    expect(running(dated(new Date(2027, 0, 27), false)).title).toBe('Sync plan');
  });

  it('counts calendar days, and points out the last week', () => {
    expect(running(dated(new Date(2027, 0, 4)))).toMatchObject({ endsSoon: false });
    expect(running(dated(new Date(2027, 0, 3)))).toMatchObject({ endsSoon: true });
    expect(running(dated(new Date(2026, 11, 28, 1))).line).toMatch(/\(1 day left\)/);
    expect(running(dated(new Date(2026, 11, 27, 23))).line).toMatch(/\(ends today\)/);
  });

  it('only the server says that a plan is over, never this device\'s clock', () => {
    const past = dated(new Date(2026, 11, 20));
    expect(running(past)).toMatchObject({ title: 'Free month', endsSoon: false });
    expect(running(past).line).toMatch(/^The end date is /);
    expect(running(past).more).not.toMatch(/After that|stops then/);
    expect(stopped(past)).toMatchObject({ title: 'Free month ended', endsSoon: false, over: true });
    expect(stopped(dated(new Date(2026, 11, 20), false)).title).toBe('Sync plan ended');
  });

  it('a plan added since the last check is not called ended', () => {
    for (const plan of [dated(new Date(2027, 1, 1)), { kind: 'endless' } as const]) {
      expect(stopped(plan).title).not.toMatch(/ended/);
      expect(stopped(plan)).toMatchObject({ over: false, more: expect.stringMatching(/Check again/) });
    }
    // This device's clock may be behind, so it is not said to run
    expect(stopped(dated(new Date(2027, 1, 1))).line).toMatch(/^The end date is /);
    expect(running({ kind: 'endless' }).more).toBeNull();
  });

  it('a failed lookup is not called "no plan"', () => {
    expect(running({ kind: 'unknown' })).toMatchObject({ line: expect.stringMatching(/Could not check/), over: false, known: false });
    expect(running({ kind: 'loading' }).known).toBe(false);
    expect(running({ kind: 'none' })).toMatchObject({ title: 'No plan', over: true, known: true });
    expect(running({ kind: 'not-needed' }).title).toBe('No plan needed');
  });
});
