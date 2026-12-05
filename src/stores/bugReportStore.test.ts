import { beforeEach, describe, expect, it } from 'vitest';
import { useBugReportStore } from './bugReportStore.ts';

describe('bugReportStore', () => {
  beforeEach(() => {
    useBugReportStore.setState({ open: false, error: null, session: 0 });
  });

  it('opens with no error for a report written from scratch', () => {
    useBugReportStore.getState().openReport();
    expect(useBugReportStore.getState()).toMatchObject({ open: true, error: null, session: 1 });
  });

  it('opens with the error a crash screen hands over, and forgets it on close', () => {
    useBugReportStore.getState().openReport({ message: 'boom', stack: 'at x' });
    expect(useBugReportStore.getState().error).toEqual({ message: 'boom', stack: 'at x' });
    useBugReportStore.getState().closeReport();
    expect(useBugReportStore.getState()).toMatchObject({ open: false, error: null });
  });

  it('counts every opening, so each one gets a fresh sheet, even close and open in one go', () => {
    const { openReport, closeReport } = useBugReportStore.getState();
    openReport();
    closeReport();
    openReport({ message: 'second' });
    expect(useBugReportStore.getState().session).toBe(2);
    openReport({ message: 'third' });
    expect(useBugReportStore.getState().session).toBe(3);
  });

  it('closing a closed sheet changes nothing', () => {
    const before = useBugReportStore.getState();
    before.closeReport();
    expect(useBugReportStore.getState()).toBe(before);
  });
});
