import { describe, expect, it } from 'vitest';
import { headerSubtitle } from './headerSubtitle.ts';

describe('headerSubtitle', () => {
  it('shows the date in My Day', () => {
    const text = headerSubtitle('my-day', 3, new Date(2026, 10, 23));
    expect(text).toBe('Monday, November 23');
  });

  it('adds how many of today\'s tasks are done in My Day', () => {
    const day = new Date(2026, 10, 23);
    expect(headerSubtitle('my-day', 5, day, { done: 1, total: 6 })).toBe('Monday, November 23 · 1 of 6 done');
    expect(headerSubtitle('my-day', 0, day, { done: 0, total: 3 })).toBe('Monday, November 23 · 0 of 3 done');
    expect(headerSubtitle('my-day', 0, day, { done: 3, total: 3 })).toBe('Monday, November 23 · All 3 done');
  });

  it('leaves the count out of My Day when there are no tasks or the numbers make no sense', () => {
    const day = new Date(2026, 10, 23);
    const date = 'Monday, November 23';
    expect(headerSubtitle('my-day', 0, day, { done: 0, total: 0 })).toBe(date);
    expect(headerSubtitle('my-day', 0, day, { done: 4, total: 3 })).toBe(date);
    expect(headerSubtitle('my-day', 0, day, { done: -1, total: 3 })).toBe(date);
    expect(headerSubtitle('my-day', 0, day, { done: 1.5, total: 3 })).toBe(date);
    expect(headerSubtitle('my-day', 0, day, { done: NaN, total: NaN })).toBe(date);
  });

  it('ignores the day count outside My Day', () => {
    expect(headerSubtitle('list', 2, new Date(), { done: 1, total: 3 })).toBe('2 open tasks');
  });

  it('counts open tasks in the other task pages, in the singular for one', () => {
    expect(headerSubtitle('list', 5)).toBe('5 open tasks');
    expect(headerSubtitle('category', 1)).toBe('1 open task');
    expect(headerSubtitle('important', 0)).toBe('Nothing to do');
  });

  it('shows nothing in Search and Settings, or for a count that makes no sense', () => {
    expect(headerSubtitle('search', 4)).toBeUndefined();
    expect(headerSubtitle('settings', 4)).toBeUndefined();
    expect(headerSubtitle('list', -1)).toBeUndefined();
    expect(headerSubtitle('list', NaN)).toBeUndefined();
  });
});
