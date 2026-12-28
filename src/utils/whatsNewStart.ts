/** Decides, when the app starts, whether to show "What's new" because the app was updated since this device last ran it. */
import { decideOnStart, markVersionSeen, readLastSeenVersion } from './lastSeenVersion.ts';
import type { KeyValueStorage } from './profiles.ts';
import type { WhatsNewContent, WhatsNewRequest } from './whatsNew.ts';

export type StartOutcome =
  | 'shown'
  /** Nothing to show, and the version is remembered */
  | 'recorded'
  /** Same version, an older one, or no storage: nothing to do */
  | 'nothing'
  /** Something else is on screen: not now, and not remembered, so the next start tries again */
  | 'postponed'
  /** The release notes could not be read: not remembered, so the next start tries again */
  | 'failed';

/**
 * Shows "What's new" once after an update.
 *
 * Robustness / pitfalls guarded against:
 * - A device that has never run this feature (nothing saved): the version is saved and nothing is shown, so a first
 *   visit and everyone's first start after this feature arrives do not open a dialog about changes they never knew of.
 * - Shown once: the version is saved BEFORE the dialog opens, and if saving fails nothing opens. Otherwise a browser that
 *   drops writes would show the same dialog on every start.
 * - Stale precondition: the notes are read asynchronously, so the saved version is read again afterwards. If another tab
 *   showed the dialog in the meantime, this one does nothing.
 * - A dialog or an add link question already on screen is not covered: the start is `postponed`, nothing is saved, and the
 *   next start asks again.
 * - Release notes that can't be read (`failed`) are not saved, so a later start retries. A version with no notes in the
 *   changelog is saved and shows nothing.
 * - The saved version never goes backwards (see `markVersionSeen`), so an older copy of the app can't make a newer one repeat.
 */
export async function announceAfterUpdate(deps: {
  storage: KeyValueStorage | null;
  currentVersion: string;
  load: (request: WhatsNewRequest) => Promise<WhatsNewContent>;
  canInterrupt: () => boolean;
  open: (request: WhatsNewRequest) => void;
}): Promise<StartOutcome> {
  const { storage, currentVersion, load, canInterrupt, open } = deps;
  if (!storage) return 'nothing';

  const lastSeen = readLastSeenVersion(storage);
  const decision = decideOnStart(lastSeen, currentVersion);
  if (decision === 'none') return 'nothing';
  if (decision === 'first-visit' || lastSeen === null) {
    return markVersionSeen(storage, currentVersion) ? 'recorded' : 'nothing';
  }

  const request: WhatsNewRequest = { kind: 'update', since: lastSeen };
  const content = await load(request);
  if (content.status === 'failed') return 'failed';

  if (decideOnStart(readLastSeenVersion(storage), currentVersion) !== 'show') return 'nothing'; // another tab was first
  if (content.status === 'none') return markVersionSeen(storage, currentVersion) ? 'recorded' : 'nothing';
  if (!canInterrupt()) return 'postponed';
  if (!markVersionSeen(storage, currentVersion)) return 'nothing';
  open(request);
  return 'shown';
}
