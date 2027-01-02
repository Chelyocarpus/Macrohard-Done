import { create } from 'zustand';
import { useReminderStore } from './reminderStore.ts';
import { useTaskStore } from './taskStore.ts';
import { ACTIVE_PROFILE_ID } from '../utils/storage.ts';
import { withTimeout } from '../sync/withTimeout.ts';
import type { SyncPoint } from '../sync/syncEngine.ts';
import { collectPushReminders, registerDevice, removeDevice, savePushReminders, type PushReminder, type PushResult, type PushService } from '../sync/pushReminders.ts';

/**
 * Whether reminders reach this device while the app is closed. That needs a signed-in account, notifications turned on here, and a
 * server that sends them. The sync store says who is signed in and when a sync has finished; the rest is decided here.
 */
export type PushStatus = 'signed-out' | 'off' | 'checking' | PushResult;

type Client = Parameters<typeof registerDevice>[0];

/** A list that could not be confirmed is sent again after this long, a few times; after that the next sync does it */
const RETRY_MS = 30_000;
const MAX_RETRIES = 3;
/** An answer other than "it works" is asked again after this long, at the next sync: the server may have been set up meanwhile */
const RECHECK_MS = 10 * 60_000;
const ASK_AGAIN: readonly PushStatus[] = ['unknown', 'unavailable', 'unsupported', 'no-plan'];
/** On a first visit the service worker is still being installed */
const WORKER_WAIT_MS = 10_000;
/** Signing out never waits longer than this for the push service or the server */
const LEAVE_MS = 3_000;

export const usePushStore = create<{ status: PushStatus }>()(() => ({ status: 'signed-out' }));

let client: Client | null = null;
/** Goes up with every sign-in and sign-out, so an answer for an earlier session is recognised and dropped */
let session = 0;
let queue: Promise<void> = Promise.resolve();
/** What the server confirmed last, so an unchanged list is not sent again */
let saved = '';
/** The list that was sent last */
let latest = '';
let retry: ReturnType<typeof setTimeout> | null = null;
let retries = 0;
/** How often in a row the server had newer data than the list was made from */
let behind = 0;
/** Sends the list that could not be confirmed in all its tries (null: there is none) */
let sendAgain: (() => Promise<void>) | null = null;
/** Reminders arrive only when this device is registered and the server has the list. What is known about each is kept apart, so that good
 * news about one never covers up bad news about the other. */
let device: PushStatus = 'signed-out';
let list: 'ok' | 'unknown' | 'no-plan' = 'ok';
/** What to say while nobody syncs here */
let idle: 'signed-out' | 'no-plan' = 'signed-out';
/** When the state of the device was last found out */
let checkedAt = 0;
let removals = 0;

const showStatus = () => usePushStore.setState({ status: device === 'ok' ? list : device });

function setDevice(status: PushStatus): void {
  checkedAt = Date.now();
  device = status;
  showStatus();
}

function setList(status: typeof list): void {
  list = status;
  showStatus();
}

/**
 * This browser's push service, or null when it has none. `wait`: a device can only be registered once its service worker is running, so
 * wait for that a while. Rejects when the browser fails or takes too long, because that says nothing about what it can do, nor whether
 * this device is still registered.
 */
async function pushService(wait: boolean): Promise<PushService | null> {
  if (!('serviceWorker' in navigator)) return null;
  let registration = await withTimeout(navigator.serviceWorker.getRegistration(), WORKER_WAIT_MS);
  if (wait && !registration?.active) registration = await withTimeout(navigator.serviceWorker.ready, WORKER_WAIT_MS);
  return (registration?.pushManager as PushService | undefined) ?? null;
}

const notificationsOn = () => {
  const { enabled, permission } = useReminderStore.getState();
  return enabled && permission === 'granted';
};

/**
 * Brings this device's registration in line with what is wanted now: registered while signed in with notifications on, else removed.
 *
 * Robustness / pitfalls guarded against:
 * - Turning on and off quickly, or signing out during a registration: the steps run one after the other, and each looks at what
 *   is wanted when it starts, so the last wish wins.
 * - An answer that arrives after the account changed: dropped (`session`).
 * - The browser fails to unsubscribe: tried again, up to MAX_RETRIES times, so the reminders of an account that left stop here.
 */
function align(): Promise<void> {
  queue = queue.then(async () => {
    const mine = session;
    const current = client;
    const wanted = () => mine === session && notificationsOn();
    if (!current || !wanted()) {
      const gone = await pushService(false).then((push) => removeDevice(current, push), () => false);
      if (mine !== session) return;
      setDevice(current ? 'off' : idle);
      if (gone) removals = 0;
      else if (removals < MAX_RETRIES) {
        removals += 1;
        setTimeout(() => { if (mine === session) void align(); }, RETRY_MS);
      }
      return;
    }
    setDevice('checking');
    const status = await registerDevice(current, await pushService(true), wanted);
    if (mine === session) setDevice(notificationsOn() ? status : 'off');
  }).catch(() => { setDevice('unknown'); });
  return queue;
}

/**
 * Before signing out, while the server still knows who is asking: takes this device off its list.
 *
 * Robustness / pitfalls guarded against:
 * - The browser fails to unsubscribe: the server has been told too, so the reminders of an account that left do not appear here.
 * - Offline, or no answer: given up after LEAVE_MS, so it never holds up the sign-out. `setPushClient(null)` unsubscribes once more.
 * - The sign-out itself fails: the caller registers the device again (`retryPush`).
 */
export async function leavePush(): Promise<void> {
  const current = client;
  if (!current) return;
  queue = queue.then(async () => { await removeDevice(current, await pushService(false)); }).catch(() => { /* unsubscribed once more after the sign-out */ });
  await withTimeout(queue, LEAVE_MS).catch(() => { /* see above */ });
}

/** Someone signed in and syncs (`next`), or nobody does (null): signed out, or the account has no plan (`reason`) */
export function setPushClient(next: Client | null, reason: typeof idle = 'signed-out'): void {
  session += 1;
  client = next;
  idle = reason;
  list = 'ok';
  removals = 0;
  saved = '';
  sendAgain = null;
  retries = 0;
  behind = 0;
  if (retry) clearTimeout(retry);
  retry = null;
  void align();
}

/** Tries again what did not work: the registration, then the list (the button in Settings) */
export async function retryPush(): Promise<void> {
  await align();
  retries = 0;
  await sendAgain?.();
}

/**
 * After a sync: gives the server the coming reminders, made from the data at `point`. Also when notifications are off on
 * this device, because another one may have them on. `syncAgain` starts another sync, which ends here again.
 *
 * Robustness / pitfalls guarded against:
 * - The same list again (coming back to the tab checks the cloud each time): not sent twice.
 * - No answer: the very same list is sent again, up to MAX_RETRIES times, never one with edits that are not in that data. A sync
 *   that finishes meanwhile replaces it, and once the server has newer data it refuses the older list.
 * - Another device saved newer data in between ('stale'): that data is fetched with a sync, and its list sent. At most MAX_RETRIES times in
 *   a row, so a server that always says so can't keep the app syncing.
 * - Every try failed, or the plan has ended: the status no longer says that reminders arrive.
 * - A server that was not ready, or could not be asked: asked again after RECHECK_MS, not only after a reload. The list is made
 *   before that wait, so it still belongs to `point`.
 */
export async function pushAfterSync(point: SyncPoint | null, syncAgain: () => void): Promise<void> {
  if (!client || !point) return;
  const mine = session;
  const reminders = collectPushReminders(useTaskStore.getState().tasks, Date.now());
  if (ASK_AGAIN.includes(device) && Date.now() - checkedAt >= RECHECK_MS) {
    const wasUnavailable = device === 'unavailable';
    const asked = align();
    if (wasUnavailable) await asked;
  }
  if (mine !== session || usePushStore.getState().status === 'unavailable') return;
  const key = JSON.stringify([point, reminders]);
  if (key === saved) return;
  retries = 0;
  await send(key, point, reminders, syncAgain);
}

async function send(key: string, point: SyncPoint, reminders: readonly PushReminder[], syncAgain: () => void): Promise<void> {
  if (!client) return;
  const mine = session;
  latest = key;
  sendAgain = null;
  if (retry) clearTimeout(retry);
  retry = null;
  const result = await savePushReminders(client, ACTIVE_PROFILE_ID, point, reminders);
  if (mine !== session || latest !== key) return; // signed out, or a newer list is on its way
  if (result === 'ok') {
    saved = key;
    behind = 0;
    setList('ok');
    if (device === 'no-plan') void align(); // the server took the list, so the plan has started
  } else if (result === 'unavailable') {
    setDevice('unavailable');
  } else if (result === 'unknown' && retries < MAX_RETRIES) {
    retries += 1;
    retry = setTimeout(() => { void send(key, point, reminders, syncAgain); }, RETRY_MS);
  } else if (result === 'stale' && behind < MAX_RETRIES) {
    behind += 1;
    syncAgain();
  } else if (result === 'stale') {
    sendAgain = async () => { behind = 0; syncAgain(); };
    setList('unknown');
  } else if (result === 'unknown' || result === 'no-plan') {
    // The server does not have the reminders: Settings must not say that they arrive
    if (result === 'unknown') sendAgain = () => send(key, point, reminders, syncAgain);
    setList(result);
  }
}

useReminderStore.subscribe((state, previous) => {
  if (client && (state.enabled !== previous.enabled || state.permission !== previous.permission)) void align();
});
