/**
 * The browser side of reminders: asking for permission and showing system notifications.
 *
 * A notification is shown through the service worker when there is one (the only way on Android, and it lets a click
 * reach the app even when it was closed), otherwise directly (desktop browsers, development).
 */
import { openTaskFromReminder } from './openTask.ts';
import type { ReminderMessage } from './reminderEngine.ts';
import { ACTIVE_PROFILE_ID } from './storage.ts';

/** `unsupported` = this browser has no notifications at all (or the page is not on a secure address) */
export type Permission = 'unsupported' | NotificationPermission;

export function currentPermission(): Permission {
  return typeof Notification === 'undefined' ? 'unsupported' : Notification.permission;
}

/**
 * Asks the browser for permission. Must run from a click or key press, or the browser may refuse to ask.
 *
 * Robustness / pitfalls guarded against:
 * - No notification support: reported as `unsupported`, nothing thrown.
 * - Already decided (allowed or blocked): the browser is not asked again, the current answer is returned.
 * - A browser that throws or never answers: reported as the current permission, so the caller never hangs.
 */
export async function askPermission(): Promise<Permission> {
  const now = currentPermission();
  if (now !== 'default') return now;
  try {
    const answer = await Promise.race([
      Notification.requestPermission(),
      new Promise<NotificationPermission>((resolve) => window.setTimeout(() => resolve(Notification.permission), 120_000)),
    ]);
    return answer;
  } catch {
    return currentPermission();
  }
}

const iconUrl = () => `${import.meta.env.BASE_URL}icon-192.png`;

/** A notification's button: the browser's own type for it is missing from TypeScript's DOM types */
interface NotificationButton {
  action: string;
  title: string;
}

/**
 * The buttons a reminder's system notification gets: 10 min and Done. Browsers show at most two (Chrome) or none
 * (Safari, Firefox), so the other choices stay in the in-app message. A summary of several reminders gets none.
 * The action names must match the ones public/sw.js passes on.
 */
export function notificationButtons(message: ReminderMessage): NotificationButton[] {
  return message.taskId ? [{ action: 'snooze-10', title: '10 min' }, { action: 'done', title: 'Done' }] : [];
}

/**
 * Shows one system notification. Rejects when it could not be shown, so the caller can try again.
 *
 * Robustness / pitfalls guarded against:
 * - Permission taken away since the setting was turned on: rejects instead of pretending (the caller then keeps the
 *   reminder for later).
 * - A service worker that exists but is not active yet, or a browser that only allows one of the two ways: the other
 *   way is tried before giving up.
 * - The same tag replaces an earlier message instead of stacking, so a repeated delivery is not a second alert.
 * - Buttons are only given to the service worker's notification: `new Notification()` throws when it gets any, so the
 *   direct way is shown without them (clicking it still opens the task).
 */
export async function showSystemNotification(message: ReminderMessage): Promise<void> {
  if (currentPermission() !== 'granted') throw new Error('Notifications are not allowed.');
  const options: NotificationOptions = {
    body: message.body,
    tag: `${ACTIVE_PROFILE_ID}:${message.tag}`, // the same as in supabase/functions/send-reminders/deliver.ts
    icon: iconUrl(),
    badge: iconUrl(),
    lang: 'en',
    // The reminder time travels with a button press, so a late press on a reminder changed meanwhile is not applied. The profile
    // travels too: by the time of the click, another one may be open.
    data: { taskId: message.taskId ?? null, time: message.taskId ? (message.times?.[message.taskId] ?? null) : null, ...(message.taskId ? { profileId: ACTIVE_PROFILE_ID } : {}) },
  };

  if ('serviceWorker' in navigator) {
    try {
      const registration = await navigator.serviceWorker.getRegistration();
      if (registration) {
        const buttons = notificationButtons(message);
        await registration.showNotification(message.title, buttons.length > 0 ? { ...options, actions: buttons } as NotificationOptions : options);
        return;
      }
    } catch {
      // try the direct way below
    }
  }

  const notification = new Notification(message.title, options);
  notification.onclick = () => {
    window.focus();
    notification.close();
    if (message.taskId) openTaskFromReminder(message.taskId);
  };
}
