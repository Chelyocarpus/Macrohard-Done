import { create } from 'zustand';
import type { ReportError } from '../utils/bugReport.ts';

interface BugReportState {
  /** Is the "Report a problem" sheet open? Not saved: a reload closes it (what was written is kept as a draft, see utils/bugReportDraft.ts). */
  open: boolean;
  /** The error the sheet was opened for (the "Report this problem" button of a crash screen), or null for a report written from scratch */
  error: ReportError | null;
  /** Counts the times the sheet was opened. The sheet is drawn with this as its key, so every opening starts with a fresh sheet,
   *  even when it is closed and opened again before the page is redrawn. */
  session: number;
  openReport: (error?: ReportError | null) => void;
  closeReport: () => void;
}

export const useBugReportStore = create<BugReportState>()((set) => ({
  open: false,
  error: null,
  session: 0,
  openReport: (error = null) => set((state) => ({ open: true, error, session: state.session + 1 })),
  closeReport: () => set((state) => (state.open ? { open: false, error: null } : state)),
}));
