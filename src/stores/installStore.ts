import { create } from 'zustand';
import {
  INSTALLED_DISPLAY_MODES,
  detectInstallDevice,
  installKind,
  isInstallHintSnoozed,
  isRunningInstalled,
  snoozeInstallHint,
  type InstallDevice,
  type InstallKind,
} from '../utils/installPrompt.ts';

/** The install event Chromium browsers fire (not part of TypeScript's DOM types yet) */
interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

/**
 * Whether and how this device can install the app: the browser's install event when it sends one, the facts needed to
 * explain Add to Home Screen on iOS, and whether the reminder in the sidebar was dismissed.
 */
interface InstallState {
  /** The browser's install event, kept until it is used (it can be used once) */
  promptEvent: BeforeInstallPromptEvent | null;
  /** The page is running as the installed app right now */
  standalone: boolean;
  /** The browser said during this visit that the app was installed (the tab itself stays a browser tab) */
  installedHere: boolean;
  /** "Not now" was pressed (now or within the last 30 days) */
  hintHidden: boolean;
  /** The install window is open */
  busy: boolean;
  /** The result of the last press of Install, in plain words */
  notice: { kind: 'ok' | 'warning' | 'error'; text: string } | null;
  device: InstallDevice;
  init: () => void;
  install: () => Promise<void>;
  hideHint: () => void;
}

const storage = (): Storage | null => {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null; // some browsers throw when site data is blocked
  }
};

const readDevice = (): InstallDevice => detectInstallDevice(
  typeof navigator === 'undefined' ? {} : { userAgent: navigator.userAgent, platform: navigator.platform, maxTouchPoints: navigator.maxTouchPoints },
);

const readStandalone = (): boolean => typeof window !== 'undefined' && isRunningInstalled(window as Parameters<typeof isRunningInstalled>[0]);

const readHintHidden = (): boolean => {
  const store = storage();
  return store ? isInstallHintSnoozed(store, Date.now()) : false;
};

/** `init` has run (it must only register its listeners once) */
let started = false;

export const useInstallStore = create<InstallState>()((set, get) => ({
  promptEvent: null,
  standalone: readStandalone(),
  installedHere: false,
  hintHidden: readHintHidden(),
  busy: false,
  notice: null,
  device: readDevice(),

  /**
   * Starts listening. Called once from main.tsx, before the first draw: the browser can send its install event before
   * any screen has opened, and an event nobody listened for is lost. Calling it again does nothing.
   */
  init: () => {
    if (started || typeof window === 'undefined') return;
    started = true;

    window.addEventListener('beforeinstallprompt', (event) => {
      event.preventDefault(); // keep it for our own button instead of the browser's automatic bar
      set({ promptEvent: event as BeforeInstallPromptEvent });
    });

    window.addEventListener('appinstalled', () => {
      set({
        promptEvent: null,
        installedHere: true,
        notice: { kind: 'ok', text: 'The app is installed. Open it from your apps list, Start menu, Dock or Home Screen.' },
      });
    });

    // Opening the installed app, or installing from the browser's own menu, changes the display mode
    if (typeof window.matchMedia === 'function') {
      for (const mode of INSTALLED_DISPLAY_MODES) {
        window.matchMedia(`(display-mode: ${mode})`).addEventListener?.('change', () => set({ standalone: readStandalone() }));
      }
    }
  },

  /**
   * Opens the browser's install window.
   *
   * Robustness / pitfalls guarded against:
   * - The browser's event works once. It is taken out of the store before it is used, so a second press (or a double
   *   click) can't call it again and fail, and `busy` blocks presses while the window is open.
   * - No event (the browser never sent one, or it was already used): nothing happens.
   * - The browser refuses to open the window, or the answer never arrives as expected: a message says to use the
   *   browser's own install option, and the app is not reported as installed.
   * - "Accepted" only means the person pressed Install. Whether the app was really installed is known when the browser
   *   sends `appinstalled`, so the message says it was started, not finished.
   * - Declined: the event is gone, so the button goes away until the browser offers again; the message says so.
   */
  install: async () => {
    const event = get().promptEvent;
    if (!event || get().busy) return;
    set({ busy: true, promptEvent: null, notice: null });
    try {
      await event.prompt();
      const choice = await event.userChoice;
      if (choice.outcome === 'accepted') {
        if (!get().installedHere) set({ notice: { kind: 'ok', text: 'Installing. In a moment the app will be in your apps list, Start menu or Dock.' } });
      } else {
        set({ notice: { kind: 'warning', text: 'Not installed. Your browser decides when to offer it again; you can always use its menu (Install app, or the install icon at the end of the address bar).' } });
      }
    } catch {
      set({ notice: { kind: 'error', text: 'The browser did not open its install window. Use its menu instead (Install app, or the install icon at the end of the address bar).' } });
    } finally {
      set({ busy: false });
    }
  },

  /**
   * Hides the reminder in the sidebar for 30 days. Hidden for this visit even when the choice could not be saved
   * (see snoozeInstallHint); it then comes back on the next visit.
   */
  hideHint: () => {
    set({ hintHidden: true });
    const store = storage();
    if (store) snoozeInstallHint(store, Date.now());
  },
}));

/** What to offer right now: nothing more to do, the install button, iOS steps, or a pointer to the browser's menu */
export function useInstallKind(): InstallKind {
  const standalone = useInstallStore((state) => state.standalone);
  const installedHere = useInstallStore((state) => state.installedHere);
  const canPrompt = useInstallStore((state) => state.promptEvent !== null);
  const device = useInstallStore((state) => state.device);
  return installKind({ installed: standalone || installedHere, canPrompt, device });
}
