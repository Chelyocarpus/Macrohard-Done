/**
 * Sends the push reminders that are due, as a plain function: the database and the push services are passed in (`DeliverDeps`), so
 * the failure paths are tested without either (deliver.test.ts). index.ts connects it to the real ones.
 */

/** One reminder for one device, as `claim_push_deliveries` returns it (supabase/optional/push-reminders.sql) */
export interface Delivery {
  delivery_id: string;
  attempt: number;
  endpoint: string;
  p256dh: string;
  auth: string;
  profile_id: string;
  task_id: string;
  remind_at: string;
  title: string;
  body: string;
}

/** `sent` and `refused` are final, `retry` may be tried again, `gone` means the device no longer exists */
export type Outcome = 'sent' | 'refused' | 'retry' | 'gone';

export interface DeliverDeps {
  now: () => number;
  /** Takes due deliveries, so no other run gets them. An empty list means there is nothing left. */
  claim: (limit: number) => Promise<Delivery[]>;
  /** Sends one message and gives the push service's HTTP status. Must have its own time limit, and reject without an answer. */
  send: (delivery: Delivery, payload: string, ttlSeconds: number) => Promise<number>;
  /** Notes how a delivery ended */
  finish: (delivery: Delivery, outcome: Outcome) => Promise<void>;
  /** Reports a problem. It is never given a title, an address or a key. */
  log: (message: string) => void;
}

export interface RunResult {
  sent: number;
  refused: number;
  retry: number;
  gone: number;
  /** Deliveries whose ending could not be noted: the next run may send them once more */
  unnoted: number;
  /** false when a limit stopped the run before everything due was handled; the next run goes on */
  complete: boolean;
}

export const BATCH_SIZE = 100;
export const MAX_BATCHES = 10;
/**
 * No new batch starts after this, however few there were. The slowest batch takes 110 seconds (10 to claim, then 5 rounds of 10 to send and 10 to note), so a
 * run ends within the 150 seconds the platform gives it, and a batch within the 3 minutes a claim lasts.
 */
export const START_LIMIT_MS = 30_000;
const PARALLEL = 20;
/** A reminder more than an hour late is no longer worth an alert (the same hour as in `claim_push_deliveries`) */
const USEFUL_FOR_SECONDS = 60 * 60;

/** The push services the server may send to. The database checks the same list; this is the last look before a request leaves. */
const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /(^|\.)push\.services\.mozilla\.com$/, /(^|\.)push\.apple\.com$/, /(^|\.)notify\.windows\.com$/];

export function isPushAddress(endpoint: string): boolean {
  try {
    const url = new URL(endpoint);
    return url.protocol === 'https:' && url.port === '' && url.username === '' && url.password === '' && PUSH_HOSTS.some((host) => host.test(url.hostname));
  } catch {
    return false;
  }
}

/** What the push service's answer means for the delivery */
export function outcomeOf(status: number): Outcome {
  if (status >= 200 && status < 300) return 'sent';
  if (status === 404 || status === 410) return 'gone';
  if (status === 408 || status === 429 || status >= 500) return 'retry';
  return 'refused';
}

/**
 * The message the service worker gets (public/sw.js). The tag is the one the app's own alert for this reminder has
 * (`showSystemNotification` in src/utils/reminderNotify.ts), so on one device the two replace each other. It starts with the profile,
 * because two profiles can hold the same task (the same backup restored in both).
 */
export function payloadFor(delivery: Delivery): string {
  const time = Date.parse(delivery.remind_at);
  return JSON.stringify({
    type: 'reminder', tag: `${delivery.profile_id}:reminder:${delivery.task_id}:${time}`, title: delivery.title, body: delivery.body,
    taskId: delivery.task_id, profileId: delivery.profile_id, time,
  });
}

/**
 * Sends everything that is due now, within limits.
 *
 * Robustness / pitfalls guarded against:
 * - Sent twice by overlapping runs: only claimed deliveries are sent, and the claim is one statement in the database.
 * - One device or push service that fails: each delivery has its own result, and the others go on.
 * - No answer from the push service: it may have arrived, so it is tried again under the same tag, which replaces the first.
 * - The result can't be noted: counted and logged, not repeated here. The claim runs out and the next run decides.
 * - An address that is not a push service: never contacted.
 * - A run without end: at most MAX_BATCHES batches, none started after START_LIMIT_MS. What is left is reported as not complete.
 */
export async function deliverDue(deps: DeliverDeps): Promise<RunResult> {
  const result: RunResult = { sent: 0, refused: 0, retry: 0, gone: 0, unnoted: 0, complete: false };
  const startedAt = deps.now();

  const handle = async (delivery: Delivery) => {
    let outcome: Outcome;
    if (!isPushAddress(delivery.endpoint)) {
      outcome = 'refused';
      deps.log(`delivery ${delivery.delivery_id}: the address is not a known push service`);
    } else {
      try {
        const late = Math.max(0, Math.floor((deps.now() - Date.parse(delivery.remind_at)) / 1000));
        const status = await deps.send(delivery, payloadFor(delivery), Math.max(60, USEFUL_FOR_SECONDS - late));
        outcome = outcomeOf(status);
        if (outcome === 'refused' || outcome === 'retry') deps.log(`delivery ${delivery.delivery_id}: the push service answered ${status}`);
      } catch (error) {
        outcome = 'retry';
        deps.log(`delivery ${delivery.delivery_id}: no answer (${error instanceof Error ? error.name : 'unknown error'})`);
      }
    }
    result[outcome] += 1;
    try {
      await deps.finish(delivery, outcome);
    } catch {
      result.unnoted += 1;
      deps.log(`delivery ${delivery.delivery_id}: could not note "${outcome}"`);
    }
  };

  for (let batch = 0; batch < MAX_BATCHES && deps.now() - startedAt < START_LIMIT_MS; batch++) {
    const claimed = await deps.claim(BATCH_SIZE);
    const queue = [...claimed];
    await Promise.all(Array.from({ length: Math.min(PARALLEL, queue.length) }, async () => {
      for (let next = queue.shift(); next; next = queue.shift()) await handle(next);
    }));
    if (claimed.length < BATCH_SIZE) {
      result.complete = true;
      break;
    }
  }
  return result;
}
