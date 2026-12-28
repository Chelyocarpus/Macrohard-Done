import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** The app, opened at `now`, with a clock the test moves. `wake` is what the browser does when the page comes back. */
async function openAt(now: Date) {
  vi.setSystemTime(now);
  vi.resetModules();
  const data = new Map<string, string>();
  let writes = 0;
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => { writes++; data.set(key, value); },
    removeItem: (key: string) => { data.delete(key); },
    clear: () => data.clear(), key: () => null, length: 0,
  });
  const onVisible: (() => void)[] = [];
  vi.stubGlobal('window', {
    addEventListener: () => {}, removeEventListener: () => {}, location: { hash: '' },
    setInterval: (run: () => void, ms: number) => setInterval(run, ms),
  });
  vi.stubGlobal('document', {
    visibilityState: 'visible',
    addEventListener: (type: string, run: () => void) => { if (type === 'visibilitychange') onVisible.push(run); },
    removeEventListener: () => {}, documentElement: { classList: { toggle: () => {}, add: () => {}, remove: () => {} } },
  });
  const { useTaskStore } = await import('./taskStore.ts');
  const { useTodayStore } = await import('./todayStore.ts');
  await vi.advanceTimersByTimeAsync(1000);
  return {
    s: () => useTaskStore.getState(),
    today: () => new Date(useTodayStore.getState().today),
    onNewDay: (run: () => void) => useTodayStore.subscribe(run),
    writes: () => writes,
    wake: () => onVisible.forEach((run) => run()),
  };
}

describe('a page that stays open past midnight', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

  it('shows the new day right at midnight, without changing or saving a task', async () => {
    // Half a minute off, so the check once a minute does not happen to fall on midnight as well
    const app = await openAt(new Date(2026, 11, 27, 23, 58, 30));
    app.s().addTask('Due on the 27th', 'all', { dueDate: new Date(2026, 11, 27) });
    app.s().addTask('Due on the 28th', 'all', { dueDate: new Date(2026, 11, 28) });
    await vi.advanceTimersByTimeAsync(5000);
    const tasks = app.s().tasks;
    const writes = app.writes();
    const count = () => app.s().getTaskCountForList('my-day');
    let redraws = 0;
    app.onNewDay(() => { redraws++; });

    await vi.advanceTimersByTimeAsync(new Date(2026, 11, 28).getTime() - Date.now() - 1);
    expect(app.today()).toEqual(new Date(2026, 11, 27));
    await vi.advanceTimersByTimeAsync(1);
    expect(app.today()).toEqual(new Date(2026, 11, 28));
    expect(count()).toBe(1);

    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(redraws).toBe(1); // the check each minute does nothing more that day
    expect(app.s().tasks).toBe(tasks);
    expect(app.writes()).toBe(writes);
  });

  it('empties My Day before the page draws the new day, and saves that', async () => {
    const app = await openAt(new Date(2026, 11, 27, 23, 59));
    app.s().addTask('Added by hand', 'all', { myDay: true });
    await vi.advanceTimersByTimeAsync(5000);
    const writes = app.writes();
    const seen: boolean[] = [];
    app.onNewDay(() => { seen.push(app.s().tasks[0].myDay); });

    await vi.advanceTimersByTimeAsync(2 * 60_000);
    expect(seen).toEqual([false]);
    expect(app.writes()).toBeGreaterThan(writes);
  });

  it('follows each day in turn, also over days of 25 and 23 hours', async () => {
    vi.stubEnv('TZ', 'Europe/Berlin'); // sets its clocks back on 25 October 2026 and forward on 28 March 2027
    const hours = (from: Date, to: Date) => (to.getTime() - from.getTime()) / 3_600_000;
    expect(hours(new Date(2026, 9, 25), new Date(2026, 9, 26))).toBe(25);
    expect(hours(new Date(2027, 2, 28), new Date(2027, 2, 29))).toBe(23);

    for (const [year, month, day] of [[2026, 9, 24], [2027, 2, 27]]) {
      const app = await openAt(new Date(year, month, day, 12, 0, 30)); // off the whole minute, see above
      for (const next of [day + 1, day + 2, day + 3]) {
        const midnight = new Date(year, month, next);
        await vi.advanceTimersByTimeAsync(midnight.getTime() - Date.now() - 1);
        expect(app.today()).toEqual(new Date(year, month, next - 1));
        await vi.advanceTimersByTimeAsync(1);
        expect(app.today()).toEqual(midnight);
      }
      vi.clearAllTimers();
    }
  });

  it('catches up when the computer slept through midnight, at the latest when the page is shown again', async () => {
    const app = await openAt(new Date(2026, 11, 27, 22));
    vi.setSystemTime(new Date(2026, 11, 30, 8)); // the clock moved on, the timers did not
    expect(app.today()).toEqual(new Date(2026, 11, 27));
    app.wake();
    expect(app.today()).toEqual(new Date(2026, 11, 30));
  });

  it('tries again after an error instead of keeping the old day', async () => {
    const app = await openAt(new Date(2026, 11, 27, 22));
    app.s().addTask('Added by hand', 'all', { myDay: true });
    await vi.advanceTimersByTimeAsync(5000);
    vi.setSystemTime(new Date(2026, 11, 28, 8));
    const { useTaskStore } = await import('./taskStore.ts');
    const stop = useTaskStore.subscribe(() => { throw new Error('a listener failed'); });
    expect(() => app.wake()).toThrow('a listener failed');
    expect(app.today()).toEqual(new Date(2026, 11, 27));
    stop();
    app.wake();
    expect(app.today()).toEqual(new Date(2026, 11, 28));
    expect(app.s().tasks[0].myDay).toBe(false);
  });
});
