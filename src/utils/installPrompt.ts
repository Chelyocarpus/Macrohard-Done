/**
 * Installing the app: what this device can do, and when to remind people of it. Plain functions with no DOM or store
 * access, so they can be tested with fakes.
 *
 * Chrome, Edge and other Chromium browsers hand the page an "install" event that the app can trigger from its own
 * button. Safari on iPhone and iPad has no such event: the only way is Share > Add to Home Screen, so the app has to
 * explain the steps in words.
 */
import type { KeyValueStorage } from './profiles.ts';

/** Where "not now" is remembered (this device only) */
export const INSTALL_HINT_KEY = 'todo-clone-install-hint';

/** After "Not now" the reminder in the sidebar stays away this long (the Settings section is always there) */
export const INSTALL_HINT_SNOOZE_MS = 30 * 24 * 60 * 60 * 1000;

/** The facts about the browser that decide how installing works */
export interface InstallEnvironment {
  userAgent: string;
  platform: string;
  maxTouchPoints: number;
}

export interface InstallDevice {
  /** iPhone, iPod or iPad (including an iPad that says it is a Mac) */
  ios: boolean;
  /** Safari itself, as opposed to Chrome, Firefox, Edge or an app's built-in browser on iOS */
  iosSafari: boolean;
}

/** Other browsers on iOS name themselves in the user agent; Safari does not */
const IOS_OTHER_BROWSERS = /CriOS|FxiOS|EdgiOS|OPiOS|OPT\/|GSA\/|DuckDuckGo|YaBrowser|Brave|Focus|Mercury/i;

/**
 * Tells iOS from everything else, and Safari from other iOS browsers.
 *
 * Robustness / pitfalls guarded against:
 * - iPadOS 13 and newer report themselves as a Mac ("MacIntel", a desktop user agent). A Mac has no touch screen, so
 *   more than one touch point on "MacIntel" means an iPad.
 * - An app's built-in browser on iOS (a link opened inside another app) has no "Safari" in its user agent, so it is
 *   not treated as Safari: Add to Home Screen is usually missing there.
 * - Missing values (tests, an unusual browser) give "not iOS" instead of an error.
 */
export function detectInstallDevice(env: Partial<InstallEnvironment>): InstallDevice {
  const userAgent = typeof env.userAgent === 'string' ? env.userAgent : '';
  const platform = typeof env.platform === 'string' ? env.platform : '';
  const touchPoints = typeof env.maxTouchPoints === 'number' ? env.maxTouchPoints : 0;
  const ios = /iPhone|iPad|iPod/i.test(userAgent) || (platform === 'MacIntel' && touchPoints > 1);
  const iosSafari = ios && /Safari\//.test(userAgent) && !IOS_OTHER_BROWSERS.test(userAgent);
  return { ios, iosSafari };
}

/** What Settings and the sidebar reminder offer */
export type InstallKind =
  /** Running as the installed app, or the browser said it was installed: nothing to offer */
  | 'installed'
  /** The browser can open its install window from our button */
  | 'prompt'
  /** iPhone or iPad in Safari: written steps for Share > Add to Home Screen */
  | 'ios-safari'
  /** iPhone or iPad in another browser: written steps, with a pointer to Safari */
  | 'ios-other'
  /** Anything else: point at the browser's own install option, if it has one */
  | 'manual';

/**
 * Picks what to offer. The order matters: being installed beats everything, and a real install event beats guessing
 * from the browser's name (Chrome on iOS never gets the event, but a browser that does get it can always use it).
 */
export function installKind(state: { installed: boolean; canPrompt: boolean; device: InstallDevice }): InstallKind {
  if (state.installed) return 'installed';
  if (state.canPrompt) return 'prompt';
  if (state.device.ios) return state.device.iosSafari ? 'ios-safari' : 'ios-other';
  return 'manual';
}

/**
 * The display modes of an installed app's own window. Not "fullscreen": a browser tab shown full screen (F11) matches
 * that too, and must still be offered the install.
 */
export const INSTALLED_DISPLAY_MODES: readonly string[] = ['standalone', 'minimal-ui', 'window-controls-overlay'];

/** True when the page is running as an installed app (own window, no browser address bar) */
export function isRunningInstalled(win: {
  matchMedia?: (query: string) => { matches: boolean };
  navigator?: { standalone?: boolean };
}): boolean {
  try {
    // iOS has its own flag; everything else reports the display mode the manifest asked for
    if (win.navigator?.standalone === true) return true;
    if (typeof win.matchMedia !== 'function') return false;
    return INSTALLED_DISPLAY_MODES
      .some((mode) => win.matchMedia!(`(display-mode: ${mode})`).matches);
  } catch {
    return false;
  }
}

/** True while "Not now" is still in effect. Never throws; unreadable or odd values mean "not hidden". */
export function isInstallHintSnoozed(storage: KeyValueStorage, now: number): boolean {
  try {
    const until = Number(storage.getItem(INSTALL_HINT_KEY));
    // A time in the far future (a damaged value or a clock that was wrong once) must not hide the reminder for ever
    return Number.isFinite(until) && until > now && until - now <= INSTALL_HINT_SNOOZE_MS;
  } catch {
    return false;
  }
}

/**
 * Remembers "Not now" and reads it back.
 *
 * Robustness / pitfalls guarded against:
 * - Storage that is full, blocked or switched off: the write is wrapped in try/catch and the function returns false, so
 *   the caller still hides the reminder for this visit (it just comes back next time).
 * - A browser that accepts the write but drops it: the value is read back, so `true` means it is really there.
 * - The end time is always `now` plus a fixed span, so repeated presses can't stretch it.
 */
export function snoozeInstallHint(storage: KeyValueStorage, now: number): boolean {
  try {
    const text = String(now + INSTALL_HINT_SNOOZE_MS);
    storage.setItem(INSTALL_HINT_KEY, text);
    return storage.getItem(INSTALL_HINT_KEY) === text;
  } catch {
    return false;
  }
}

/** The written steps for iPhone and iPad, in order. Used by Settings. */
export const IOS_SAFARI_STEPS: readonly string[] = [
  'Tap the Share button, the square with an arrow pointing up. On an iPhone it is in the bar at the bottom (if you only see ⋯, tap that first); on an iPad it is at the top.',
  'Scroll down and tap “Add to Home Screen”. If you don’t see it, tap “More” at the end of the row of actions first.',
  'Tap “Add” in the top corner.',
  'Open the app from its new icon on your Home Screen.',
];

export const IOS_OTHER_STEPS: readonly string[] = [
  'Tap the browser’s Share button or its menu, and look for “Add to Home Screen”.',
  'If it isn’t there, open this page in Safari and follow the steps for Safari instead.',
];
