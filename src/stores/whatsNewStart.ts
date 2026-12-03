import { useUiStore } from './uiStore.ts';
import { isModalOpen } from '../hooks/useModalOpen.ts';
import { APP_VERSION } from '../utils/appInfo.ts';
import { browserStorage } from '../utils/lastSeenVersion.ts';
import { loadWhatsNew } from '../utils/whatsNew.ts';
import { announceAfterUpdate } from '../utils/whatsNewStart.ts';

let started = false;

/**
 * Opens "What's new" once when the app starts on a newer version than this device last showed it for. Called once from
 * main.tsx. Calling it again does nothing. The rules (first visit, once only, not over another dialog) are in
 * `announceAfterUpdate`.
 */
export function startWhatsNewAfterUpdate(): void {
  if (started || typeof window === 'undefined') return;
  started = true;
  void announceAfterUpdate({
    storage: browserStorage(),
    currentVersion: APP_VERSION,
    load: (request) => loadWhatsNew(request, APP_VERSION),
    // An add link's question may be about to appear, and a dialog or panel may be open: don't cover them
    canInterrupt: () => !isModalOpen() && useUiStore.getState().pendingAdd === null,
    open: (request) => useUiStore.getState().openWhatsNew(request),
  }).catch(() => {}); // a problem here must never affect the app
}
