import { describe, expect, it } from 'vitest';
import { planQuickAdd } from '../utils/quickAdd.ts';
import { FREE_PROFILES, parsePrice, profileLimit, QUICK_ADD_EXAMPLE } from './planOffer.ts';

describe('parsePrice', () => {
  it('shows the price as it was written, and nothing when it is missing or too long to be one', () => {
    expect(parsePrice(' €3 ')).toBe('€3');
    for (const value of [undefined, '', '   ', 'x'.repeat(21)]) expect(parsePrice(value)).toBeNull();
  });
});

it('the example on the Plans page sets the day, time and star, as the page says', () => {
  const now = new Date(2026, 10, 25, 10); // a Wednesday
  const task = planQuickAdd(QUICK_ADD_EXAMPLE, { view: 'all', categories: [], lists: [], now });
  expect(task).toMatchObject({ title: 'Pay rent', options: { important: true, dueDate: new Date(2026, 10, 27), dueTime: 9 * 60 } });
});

describe('profileLimit', () => {
  const identity = { label: 'a@example.com', method: 'email' } as unknown as Parameters<typeof profileLimit>[1]['identity'];
  it('limits people without a plan: signed out, or refused by the server', () => {
    expect(profileLimit(true, { phase: 'signed-out', identity: null, checking: false })).toBe(FREE_PROFILES);
    expect(profileLimit(true, { phase: 'needs-plan', identity, checking: false })).toBe(FREE_PROFILES);
  });
  it('does not limit a plan, one that could not be checked, or a start that failed', () => {
    for (const phase of ['idle', 'syncing', 'conflict', 'error', 'unknown'] as const) expect(profileLimit(true, { phase, identity, checking: false })).toBeNull();
    expect(profileLimit(true, { phase: 'error', identity: null, checking: false })).toBeNull();
  });
  it('does not limit someone while it is not known who is signed in, but does once the answer is no plan', () => {
    expect(profileLimit(true, { phase: 'signed-out', identity: null, checking: true })).toBeNull();
    expect(profileLimit(true, { phase: 'needs-plan', identity, checking: true })).toBe(FREE_PROFILES);
  });
  it('does not limit a copy without plans', () => {
    expect(profileLimit(false, { phase: 'signed-out', identity: null, checking: false })).toBeNull();
    expect(profileLimit(false, { phase: 'off', identity: null, checking: false })).toBeNull();
  });
});
