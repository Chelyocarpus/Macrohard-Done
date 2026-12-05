/**
 * The report being written, kept on this device so closing the sheet, a failed send or a reload loses nothing.
 * It is also what makes sending safe to repeat: the draft's `id` goes into the report, and the Worker normally makes only one
 * issue for one id.
 *
 * Plain functions over a tiny storage interface, so they can be tested with a fake. Nothing here sends anything: a report
 * leaves this device only when the person presses Send, never in the background.
 */
import type { KeyValueStorage } from './profiles.ts';
import { REPORT_LIMITS } from './bugReport.ts';

export const BUG_REPORT_DRAFT_KEY = 'todo-clone-bug-report-draft';

export interface Draft {
  /** Goes into the report. Sending the same id again normally makes no second issue. */
  id: string;
  text: string;
  includeDetails: boolean;
  /** A send was started with this id and its result is not `sent`. The Worker may or may not have the report. */
  attempted: boolean;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function newDraft(makeId: () => string): Draft {
  return { id: makeId(), text: '', includeDetails: true, attempted: false };
}

/** The saved draft, or null when there is none, it is damaged, or storage can't be read. Never throws. */
export function loadDraft(storage: KeyValueStorage | null): Draft | null {
  if (!storage) return null;
  try {
    const text = storage.getItem(BUG_REPORT_DRAFT_KEY);
    if (text === null) return null;
    const data: unknown = JSON.parse(text);
    if (typeof data !== 'object' || data === null) return null;
    const draft = data as Record<string, unknown>;
    if (typeof draft.id !== 'string' || !UUID.test(draft.id)) return null;
    if (typeof draft.text !== 'string' || draft.text.length > REPORT_LIMITS.text) return null;
    if (typeof draft.includeDetails !== 'boolean' || typeof draft.attempted !== 'boolean') return null;
    return { id: draft.id, text: draft.text, includeDetails: draft.includeDetails, attempted: draft.attempted };
  } catch {
    return null;
  }
}

/**
 * Saves the draft. A draft with nothing written (and no send under way) is removed instead of saved, so a person who
 * only looked at the sheet leaves nothing behind.
 *
 * Robustness / pitfalls guarded against:
 * - Storage that is full, blocked or switched off: the write is wrapped in try/catch and the result says whether it is
 *   really saved, so the sheet still works (the text stays on screen) and nothing throws.
 * - A browser that accepts the write but drops it: the value is read back.
 */
export function saveDraft(storage: KeyValueStorage | null, draft: Draft): boolean {
  if (!storage) return false;
  try {
    if (draft.text.trim() === '' && !draft.attempted) {
      storage.removeItem(BUG_REPORT_DRAFT_KEY);
      return true;
    }
    const value = JSON.stringify(draft);
    storage.setItem(BUG_REPORT_DRAFT_KEY, value);
    return storage.getItem(BUG_REPORT_DRAFT_KEY) === value;
  } catch {
    return false;
  }
}

/** Forgets the draft (after a report was sent) */
export function clearDraft(storage: KeyValueStorage | null): void {
  try {
    storage?.removeItem(BUG_REPORT_DRAFT_KEY);
  } catch {
    // nothing more can be done
  }
}

/**
 * Forgets the saved draft only if it is still the report with this id.
 *
 * Robustness / pitfalls guarded against:
 * - A send that ends after the sheet was closed and opened again, and the person edited the text meanwhile (an edit of a tried
 *   draft gets a new id and is saved): the confirmation is about the old id, so clearing unconditionally would delete the
 *   newer text. The stored id is compared first; only the sent report's own draft (or a damaged or missing one) is removed.
 * - The check and the removal are not atomic, but this runs on one thread and storage calls do not yield, so nothing can
 *   change the draft between them.
 */
export function clearDraftIfSent(storage: KeyValueStorage | null, sentId: string): void {
  const stored = loadDraft(storage);
  if (stored === null || stored.id === sentId) clearDraft(storage);
}

/**
 * The draft after the person changed the text or the details switch.
 *
 * If a send was started, the Worker may already hold a report with this id. Sending changed content under the same id
 * would be answered "ok, already have it" and the change would be lost, so changed content gets a new id. The worst
 * case is then one duplicate issue (the first send did arrive), never a lost edit.
 */
export function editDraft(draft: Draft, change: { text?: string; includeDetails?: boolean }, makeId: () => string): Draft {
  const text = change.text ?? draft.text;
  const includeDetails = change.includeDetails ?? draft.includeDetails;
  if (text === draft.text && includeDetails === draft.includeDetails) return draft;
  if (draft.attempted) return { id: makeId(), text, includeDetails, attempted: false };
  return { ...draft, text, includeDetails };
}

/** The draft after a send that did not end in `sent`: from now on, changed content needs a new id */
export function markAttempted(draft: Draft): Draft {
  return draft.attempted ? draft : { ...draft, attempted: true };
}
