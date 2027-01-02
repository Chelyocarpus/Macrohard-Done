/**
 * The Supabase Edge Function that sends push reminders. A schedule in the database calls it every minute (README, "Reminders when
 * the app is closed"). The logic is in deliver.ts.
 *
 * Robustness / pitfalls guarded against:
 * - Called by anyone: the platform's own check is off (supabase/config.toml), so the caller must send REMINDER_CRON_SECRET. It is a
 *   secret of its own, because the database keeps the headers of waiting requests in a table: reading it there only lets someone
 *   start a run, which sends nothing that is not due.
 * - Setup that is not finished, or a push key with a typing error: it answers 500 and says what is wrong, before anything is claimed.
 *   A caller that has not shown the secret is never told what is missing; that is only in the logs.
 * - A push service that never answers, or one that points elsewhere: every request has a time limit and redirects are not followed.
 */
import { generateRequestDetails, getVapidHeaders } from 'npm:web-push@4.0.0';
import { deliverDue, type Delivery } from './deliver.ts';

const SEND_TIMEOUT_MS = 10_000;
const DATABASE_TIMEOUT_MS = 10_000;

function setting(name: string): string {
  const value = Deno.env.get(name)?.trim();
  if (!value) throw new Error(`${name} is not set`);
  return value;
}

/** The key with full rights that Supabase gives every function: the current kind, or the older one */
function databaseKey(): string {
  try {
    const keys = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') ?? '{}') as Record<string, unknown>;
    if (typeof keys.default === 'string' && keys.default) return keys.default;
  } catch { /* the older kind below */ }
  return setting('SUPABASE_SERVICE_ROLE_KEY');
}

/** Compares fingerprints, so the time it takes says nothing about how much of a guess was right */
async function sameSecret(given: string, expected: string): Promise<boolean> {
  const digest = async (text: string) => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
  const [a, b] = await Promise.all([digest(given), digest(expected)]);
  return a.reduce((difference, byte, index) => difference | (byte ^ b[index]), 0) === 0;
}

const answer = (status: number, body: unknown) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

Deno.serve(async (request) => {
  if (request.method !== 'POST') return answer(405, { error: 'Use POST' });
  try {
    const cronSecret = Deno.env.get('REMINDER_CRON_SECRET')?.trim();
    if (!cronSecret) {
      console.error('REMINDER_CRON_SECRET is not set');
      return answer(500, { error: 'The setup is not finished. The logs say what is missing.' });
    }
    if (!await sameSecret(request.headers.get('x-cron-secret') ?? '', cronSecret)) return answer(401, { error: 'Not allowed' });

    const databaseUrl = setting('SUPABASE_URL');
    const key = databaseKey();
    const vapidDetails = { subject: setting('VAPID_SUBJECT'), publicKey: setting('VAPID_PUBLIC_KEY'), privateKey: setting('VAPID_PRIVATE_KEY') };

    // Signs once for nothing: keys that can't sign stop the run here, instead of using up the attempts of every reminder
    getVapidHeaders('https://fcm.googleapis.com', vapidDetails.subject, vapidDetails.publicKey, vapidDetails.privateKey, 'aes128gcm');

    const call = async (name: string, args: Record<string, unknown>): Promise<unknown> => {
      const response = await fetch(`${databaseUrl}/rest/v1/rpc/${name}`, {
        method: 'POST',
        // Only the older kind of key is a token that also goes into Authorization
        headers: { 'Content-Type': 'application/json', apikey: key, ...(key.startsWith('sb_') ? {} : { Authorization: `Bearer ${key}` }) },
        body: JSON.stringify(args),
        signal: AbortSignal.timeout(DATABASE_TIMEOUT_MS),
      });
      if (!response.ok) throw new Error(`${name} answered ${response.status}`);
      return response.json();
    };

    const result = await deliverDue({
      now: Date.now,
      claim: async (limit) => await call('claim_push_deliveries', { p_limit: limit }) as Delivery[],
      finish: async (delivery, outcome) => {
        await call('finish_push_delivery', { p_delivery: delivery.delivery_id, p_attempt: delivery.attempt, p_outcome: outcome });
      },
      send: async (delivery, payload, ttlSeconds) => {
        const details = generateRequestDetails(
          { endpoint: delivery.endpoint, keys: { p256dh: delivery.p256dh, auth: delivery.auth } },
          payload,
          { vapidDetails, TTL: ttlSeconds, urgency: 'high', contentEncoding: 'aes128gcm' },
        );
        const response = await fetch(details.endpoint, {
          method: details.method, headers: details.headers as Record<string, string>, body: details.body,
          redirect: 'manual', signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
        });
        await response.body?.cancel();
        return response.status;
      },
      log: (message) => console.warn(message),
    });
    if (!result.complete) console.warn('Stopped at a limit. The next run goes on.');
    return answer(200, result);
  } catch (error) {
    console.error('Sending reminders failed:', error instanceof Error ? error.message : 'unknown error');
    return answer(500, { error: error instanceof Error ? error.message : 'unknown error' });
  }
});
