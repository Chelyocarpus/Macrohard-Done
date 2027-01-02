import type { Task } from '../types/index.ts';
import { messageFor } from '../utils/reminderEngine.ts';
import { reminderTime } from '../utils/reminders.ts';
import { toReminderTasks } from '../utils/reminderTime.ts';
import type { SyncPoint } from './syncEngine.ts';
import { withTimeout } from './withTimeout.ts';

/**
 * Reminders that reach this device while the app is closed. The server sends them (supabase/optional/push-reminders.sql and
 * supabase/functions/send-reminders); this file tells it which device wants them and which reminders are coming.
 *
 * The Supabase client and the browser's push service are passed in, so every failure path is tested with fakes
 * (pushReminders.test.ts).
 */

/** The most reminders the server takes for one profile; the soonest go first */
export const MAX_PUSH_REMINDERS = 500;
/** A reminder this late is not sent any more (the same hour as on the server), so it is not saved there either */
const STILL_SENT_MS = 60 * 60 * 1000;
const MAX_TITLE = 200;
const MAX_TASK_ID = 100;
const TIMEOUT_MS = 15_000;
/** The REST service: "there is no such function", so push reminders were never set up on this server */
const NO_SUCH_FUNCTION = 'PGRST202';

export interface PushReminder {
  task_id: string;
  remind_at: string;
  title: string;
  body: string;
}

/** Text the database accepts: no half characters and no zero character (either would make it refuse the whole list), cut by whole characters */
const cleanText = (text: string) => Array.from(text.replace(/\p{Surrogate}/gu, '\uFFFD').split('\0').join('')).slice(0, MAX_TITLE).join('');

/** The reminders the server should send for these tasks, by the same rules as the app's own alerts (`dueReminders`) */
export function collectPushReminders(tasks: readonly Task[], now: number): PushReminder[] {
  const coming: { time: number; reminder: PushReminder }[] = [];
  for (const task of toReminderTasks(tasks)) {
    const time = reminderTime(task);
    if (task.completed || time === null || time <= now - STILL_SENT_MS) continue;
    if (task.updatedAt && task.updatedAt.getTime() > time) continue; // changed after its time: the person knows about it
    if (task.id.length === 0 || task.id.length > MAX_TASK_ID) continue;
    // Written as it reads at the moment it arrives, not now
    const message = messageFor({ taskId: task.id, title: cleanText(task.title), time, ...(task.due !== undefined ? { due: task.due } : {}) }, time);
    coming.push({ time, reminder: { task_id: task.id, remind_at: new Date(time).toISOString(), title: message.title, body: message.body } });
  }
  return coming.sort((a, b) => a.time - b.time).slice(0, MAX_PUSH_REMINDERS).map((item) => item.reminder);
}

/** `unavailable`: this server does not send reminders. `unknown`: it could not be asked, or the answer was lost. */
export type PushResult = 'ok' | 'no-plan' | 'stale' | 'unavailable' | 'unsupported' | 'unknown';

interface RpcClient {
  rpc(name: string, args?: Record<string, unknown>): PromiseLike<{ data: unknown; error: { code?: string; message?: string } | null }>;
}

/** The part of the browser's PushSubscription this file uses */
export interface Subscription {
  endpoint: string;
  options: { applicationServerKey: ArrayBuffer | null };
  toJSON(): { keys?: Record<string, string> };
  unsubscribe(): Promise<boolean>;
}

/** The part of the browser's PushManager this file uses */
export interface PushService {
  getSubscription(): Promise<Subscription | null>;
  subscribe(options: { userVisibleOnly: true; applicationServerKey: Uint8Array<ArrayBuffer> }): Promise<Subscription>;
}

function bytesOf(key: string): Uint8Array<ArrayBuffer> {
  const text = atob(key.replace(/-/g, '+').replace(/_/g, '/'));
  const bytes = new Uint8Array(text.length);
  for (let index = 0; index < text.length; index++) bytes[index] = text.charCodeAt(index);
  return bytes;
}

function sameKey(current: ArrayBuffer | null, wanted: Uint8Array): boolean {
  if (!current) return false;
  const bytes = new Uint8Array(current);
  return bytes.length === wanted.length && bytes.every((byte, index) => byte === wanted[index]);
}

/**
 * Registers this device with the server. The person has already allowed notifications.
 *
 * Robustness / pitfalls guarded against:
 * - Run at every start: the browser gives the same address again and the server updates the same row, so nothing doubles. An
 *   address the browser replaced meanwhile is repaired this way too.
 * - The server got a new key: messages for the old one would be refused, so the device subscribes again.
 * - Signed out, or notifications turned off, while waiting: `wanted` is asked after every wait. A device that is no longer wanted
 *   is unsubscribed, also when the server already has it.
 * - No answer: 'unknown', never 'ok'. Registering again is always safe.
 */
export async function registerDevice(client: RpcClient, push: PushService | null, wanted: () => boolean): Promise<PushResult> {
  if (!push) return 'unsupported';
  try {
    const { data: key, error } = await withTimeout(Promise.resolve(client.rpc('push_server_key')), TIMEOUT_MS);
    if (error) return error.code === NO_SUCH_FUNCTION ? 'unavailable' : 'unknown';
    if (typeof key !== 'string' || !key) return 'unavailable';
    const serverKey = bytesOf(key);

    let subscription = await withTimeout(push.getSubscription(), TIMEOUT_MS);
    if (subscription && !sameKey(subscription.options.applicationServerKey, serverKey)) {
      await withTimeout(subscription.unsubscribe(), TIMEOUT_MS);
      subscription = null;
    }
    if (!wanted()) return 'unknown';
    subscription ??= await withTimeout(push.subscribe({ userVisibleOnly: true, applicationServerKey: serverKey }), TIMEOUT_MS);
    if (!wanted()) {
      await withTimeout(subscription.unsubscribe(), TIMEOUT_MS);
      return 'unknown';
    }

    const keys = subscription.toJSON().keys ?? {};
    const answer = await withTimeout(Promise.resolve(client.rpc('register_push_device', { p_endpoint: subscription.endpoint, p_p256dh: keys.p256dh, p_auth: keys.auth })), TIMEOUT_MS);
    if (!wanted()) {
      await withTimeout(subscription.unsubscribe(), TIMEOUT_MS);
      return 'unknown';
    }
    if (answer.error) return 'unknown';
    return answer.data === 'ok' || answer.data === 'no-plan' ? answer.data : 'unknown';
  } catch {
    return 'unknown';
  }
}

/**
 * Stops push reminders on this device. True when it is certain that none will arrive.
 *
 * Robustness / pitfalls guarded against:
 * - Offline, or a server that does not answer: the browser's own unsubscribe makes the address dead, and the server forgets it the
 *   first time it tries to use it. So the server is told, but never waited for.
 * - Already signed out (`client` is null): the server can't be told any more. A person's own sign-out tells it first (`leavePush`).
 */
export async function removeDevice(client: RpcClient | null, push: PushService | null): Promise<boolean> {
  if (!push) return true;
  try {
    const subscription = await withTimeout(push.getSubscription(), TIMEOUT_MS);
    if (!subscription) return true;
    if (client) Promise.resolve(client.rpc('remove_push_device', { p_endpoint: subscription.endpoint })).catch(() => { /* see above */ });
    await withTimeout(subscription.unsubscribe(), TIMEOUT_MS);
    return (await withTimeout(push.getSubscription(), TIMEOUT_MS)) === null;
  } catch {
    return false;
  }
}

/**
 * Gives the server the coming reminders of one profile, made from the data at `point`.
 *
 * Robustness / pitfalls guarded against:
 * - A device that is behind: the server takes the list only for the data it holds now, and answers 'stale' otherwise. Nothing
 *   is changed then, and the caller syncs again to bring both.
 * - No answer: 'unknown'. Sending the same list again changes nothing, so a retry is safe.
 */
export async function savePushReminders(client: RpcClient, profileId: string, point: SyncPoint, reminders: readonly PushReminder[]): Promise<PushResult> {
  try {
    const { data, error } = await withTimeout(Promise.resolve(client.rpc('save_push_reminders', { p_profile_id: profileId, p_generation: point.generation, p_seq: point.seq, p_reminders: reminders })), TIMEOUT_MS);
    if (error) return error.code === NO_SUCH_FUNCTION ? 'unavailable' : 'unknown';
    return data === 'ok' || data === 'stale' || data === 'no-plan' ? data : 'unknown';
  } catch {
    return 'unknown';
  }
}
