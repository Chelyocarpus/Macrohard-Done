import { useToastStore } from './toastStore.ts';
import { useUiStore } from './uiStore.ts';
import { createUpdateWatcher, fetchLatestBuildId } from '../utils/updateWatch.ts';

/** How often a tab that stays open and visible looks for a new version (on top of coming back to it or going online) */
const CHECK_EVERY_MS = 30 * 60 * 1000;

let started = false;

/**
 * Starts looking for a newer version of the app, and shows a message with a Reload button when there is one. Called once
 * from main.tsx in production builds (a development server has no versions). Calling it again does nothing.
 *
 * The message stays until it is closed: reloading is the person's choice, because it would interrupt what they are doing.
 * Reloading keeps your tasks: the task store saves a waiting write when the page is left (the "pagehide" handler in
 * taskStore.ts). The one exception is a task-details edit typed in the last half second, which the form's own delay
 * (useAutoSave.ts) has not handed over yet, the same as when closing the tab.
 */
export function startUpdateNotice(): void {
  if (started || typeof window === 'undefined' || typeof document === 'undefined') return;
  started = true;

  const watcher = createUpdateWatcher({
    running: __BUILD_ID__,
    fetchLatest: () => fetchLatestBuildId(`${import.meta.env.BASE_URL}version.json`),
    onNewVersion: () => {
      useToastStore.getState().addToast({
        title: 'New version available',
        description: 'Reload to switch to it. Your tasks stay as they are.',
        variant: 'info',
        duration: 0, // stays until closed, whatever the "How long messages stay" setting is
        action: { label: 'Reload', onClick: () => window.location.reload() },
        // What the update brings, read from the server's changelog, so it can be read before reloading
        secondaryAction: { label: "What's new", onClick: () => useUiStore.getState().openWhatsNew({ kind: 'incoming' }) },
      });
    },
  });

  const check = () => { void watcher.check(); };
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') check(); });
  window.addEventListener('online', check);
  window.setInterval(() => { if (document.visibilityState === 'visible') check(); }, CHECK_EVERY_MS);
  check();
}
