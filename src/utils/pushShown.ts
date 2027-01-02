/**
 * Reminders this device has shown. The service worker can't reach the app's storage, so the two leave each other notes in a cache, one
 * address per reminder: `push-shown/<profile>/<task>/<time>` (public/sw.js uses the same).
 * - The worker notes what it showed while the app could not be told, so the app does not call the same reminder "missed".
 * - The app notes what it showed, so a push for it that arrives just after the app was closed does not alert again.
 */
export const PUSH_SHOWN_CACHE = 'done-push-shown';
/** The oldest go when there are more (the same number as in public/sw.js). As many as the server keeps reminders for one account, so that
 * none is lost before the app has read it. */
const MAX_NOTES = 5000;
/** A push comes at most an hour late, so after a day a note is only there for the app to read */
const KEEP_MS = 24 * 60 * 60_000;

export interface ShownReminder {
  profileId: string;
  taskId: string;
  time: number;
}

const addressOf = (profileId: string, taskId: string, time: number) =>
  new URL(`push-shown/${[profileId, taskId, String(time)].map(encodeURIComponent).join('/')}`, new URL(import.meta.env.BASE_URL, window.location.href));

export function parseShown(address: string): ShownReminder | null {
  try {
    const parts = new URL(address).pathname.split('/').slice(-4);
    if (parts.length !== 4 || parts[0] !== 'push-shown' || !/^\d{1,16}$/.test(parts[3])) return null;
    return { profileId: decodeURIComponent(parts[1]), taskId: decodeURIComponent(parts[2]), time: Number(parts[3]) };
  } catch {
    return null;
  }
}

/**
 * The notes for this profile.
 *
 * Robustness / pitfalls guarded against:
 * - No cache storage, or one that fails: an empty list. The app then alerts once more, which is better than never.
 * - The notes of another profile: left for when that profile opens.
 */
export async function readShown(profileId: string): Promise<ShownReminder[]> {
  try {
    if (typeof caches === 'undefined' || !await caches.has(PUSH_SHOWN_CACHE)) return [];
    const cache = await caches.open(PUSH_SHOWN_CACHE);
    return (await cache.keys()).map((request) => parseShown(request.url)).filter((item): item is ShownReminder => item?.profileId === profileId);
  } catch {
    return [];
  }
}

/**
 * Notes reminders the app has just shown (`times`: task to reminder time).
 *
 * Robustness / pitfalls guarded against:
 * - No cache storage, or a full one: nothing is noted. A push that arrives after the app was closed may then alert once more.
 * - Notes without end: only the newest MAX_NOTES are kept.
 */
export async function noteShown(profileId: string, times: Readonly<Record<string, number>>): Promise<void> {
  try {
    if (typeof caches === 'undefined') return;
    const cache = await caches.open(PUSH_SHOWN_CACHE);
    for (const [taskId, time] of Object.entries(times)) await cache.put(addressOf(profileId, taskId, time), new Response(''));
    const keys = await cache.keys();
    await Promise.all(keys.slice(0, Math.max(0, keys.length - MAX_NOTES)).map((key) => cache.delete(key)));
  } catch { /* see above */ }
}

/**
 * Removes notes the app no longer needs: `recorded` are those its own saved record of shown reminders has.
 *
 * Robustness / pitfalls guarded against:
 * - A push that still arrives for one of them would alert again: notes of the last day stay.
 * - Storage that fails: the note stays, which only costs a little space.
 */
export async function forgetShown(recorded: readonly ShownReminder[], now: number): Promise<void> {
  const old = recorded.filter(({ time }) => time < now - KEEP_MS);
  if (old.length === 0) return;
  try {
    const cache = await caches.open(PUSH_SHOWN_CACHE);
    await Promise.all(old.map(({ profileId, taskId, time }) => cache.delete(addressOf(profileId, taskId, time))));
  } catch { /* see above */ }
}
