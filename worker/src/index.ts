/**
 * The bug report Worker: takes an anonymous report from the app and opens a GitHub issue for it.
 *
 * The app can't call GitHub itself, because that needs a token and a token in the app would be public. The token lives
 * here, as a secret. The person's identity never reaches GitHub: the browser talks only to this Worker, and the issue is
 * written by the token's account.
 *
 * Order of the checks, cheapest first, so abuse costs as little as possible:
 * origin, size, shape, seen before, rate limit, Turnstile bot check, then GitHub.
 */
import { LIMITS, makeBody, makeTitle, parseReport } from './report.ts';

/** The part of a Workers KV namespace this file uses */
export interface KvLike {
  get(key: string): Promise<string | null>;
  put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>;
}

/** The part of the Workers Rate Limiting binding this file uses */
export interface LimiterLike {
  limit(options: { key: string }): Promise<{ success: boolean }>;
}

export interface Env {
  /** Secret: a fine-grained GitHub token with only "Issues: Read and write" on one repository */
  GITHUB_TOKEN: string;
  /** Secret: the Turnstile widget's secret key */
  TURNSTILE_SECRET: string;
  /** "owner/name" of the repository that receives the issues */
  REPO: string;
  /** The app's origins (scheme and host, no path), separated by commas. Only these may send reports. */
  ALLOWED_ORIGINS: string;
  /** Ids of reports that already became an issue (so a retried report is not made twice) */
  SEEN: KvLike;
  LIMITER: LimiterLike;
}

/**
 * How long a report id is remembered. A repeat of a report that arrives after this can open a second issue: the app keeps an
 * unsent draft (and so its id) until the person sends or deletes it, so there is no limit on how late a repeat can come. That is
 * accepted: it needs a send whose answer was lost, followed by a long wait, and the id in the issue makes the duplicate easy to spot.
 */
const SEEN_TTL_SECONDS = 15 * 24 * 60 * 60;
const TURNSTILE_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
const TURNSTILE_TIMEOUT_MS = 5_000;
const GITHUB_TIMEOUT_MS = 10_000;
const REPO_PATTERN = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

function allowedOrigins(env: Env): string[] {
  return (env.ALLOWED_ORIGINS ?? '').split(',').map((origin) => origin.trim()).filter((origin) => origin !== '');
}

/** A JSON answer. `origin` is set only for an allowed origin, so the browser lets that page read the answer. */
function reply(status: number, body: unknown, origin: string | null, extra: Record<string, string> = {}): Response {
  const headers = new Headers({ 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...extra });
  if (origin) {
    headers.set('Access-Control-Allow-Origin', origin);
    headers.append('Vary', 'Origin');
  }
  return new Response(status === 204 ? null : JSON.stringify(body), { status, headers });
}

/**
 * Reads at most `max` bytes of the body, as text. Returns null as soon as the body is too big, without reading the rest,
 * whether the size was announced in Content-Length or only shows while the body streams in.
 */
async function readCapped(request: Request, max: number): Promise<string | null> {
  const announced = Number(request.headers.get('content-length'));
  if (Number.isFinite(announced) && announced > max) return null;
  if (!request.body) return '';
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let total = 0;
  let text = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) {
      await reader.cancel().catch(() => {});
      return null;
    }
    text += decoder.decode(value, { stream: true });
  }
  return text + decoder.decode();
}

/**
 * A short hash of the visitor's address, used only as the rate limit's key, so this code never handles the address itself
 * after this point. It is not logged and this Worker does not store it. It is a plain hash, not a secret one: someone who
 * already has the hash could try every IPv4 address to find the one it came from, so treat it as the address.
 */
async function limiterKey(request: Request): Promise<string> {
  const address = request.headers.get('cf-connecting-ip') ?? 'unknown';
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(address));
  return Array.from(new Uint8Array(digest).slice(0, 8), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

type BotCheck = 'pass' | 'fail' | 'unavailable';

/** Turnstile's error codes are short lowercase words like "invalid-input-secret". Anything else is not logged. */
const SAFE_ERROR_CODE = /^[a-z0-9-]{1,64}$/;
/** Codes that mean the Worker's own TURNSTILE_SECRET is missing or wrong: nothing the visitor did */
const SECRET_ERROR_CODES = ['missing-input-secret', 'invalid-input-secret'];

/** At most this many of Turnstile's error codes are looked at, and at most LOGGED_CODES of them are written to the log */
const MAX_CODES = 20;
const LOGGED_CODES = 5;

/**
 * What Turnstile answered: whether it said yes, and its error codes (all the safe ones, up to MAX_CODES). Null when the
 * answer is not JSON. A body that can't be read at all is not "not JSON": that throws, and the caller reports a failed request.
 */
async function readTurnstileAnswer(response: Response): Promise<{ success: boolean; codes: string[] } | null> {
  const text = await response.text();
  try {
    const data = JSON.parse(text) as { success?: unknown; 'error-codes'?: unknown } | null;
    if (typeof data !== 'object' || data === null) return null;
    const raw = Array.isArray(data['error-codes']) ? data['error-codes'].slice(0, MAX_CODES) : [];
    const codes = raw.filter((code): code is string => typeof code === 'string' && SAFE_ERROR_CODE.test(code));
    return { success: data.success === true, codes };
  } catch {
    return null;
  }
}

/** The codes as they are written to the log: the first few, as plain words */
function logCodes(codes: string[]): string {
  return codes.slice(0, LOGGED_CODES).join(', ');
}

/**
 * Asks Cloudflare whether the token is genuine. "unavailable" means no answer, or a Worker setting that is wrong: the
 * visitor did nothing wrong, and the app may try again later.
 *
 * Robustness / pitfalls guarded against:
 * - A token is good for one check only, and this call uses it up. It is never repeated here: "unavailable" goes back to
 *   the app, which asks for a fresh token before the next send.
 * - A wrong or missing TURNSTILE_SECRET looks like an outage to the visitor (Cloudflare answers it with HTTP 400). It is
 *   logged by name, so `wrangler tail` shows what is wrong.
 * - Secrets and tokens in logs: only the HTTP status and Turnstile's error codes are logged, and a code is logged only if it
 *   is a short lowercase word (the first five of at most twenty read), so an odd answer can't put anything else in the log.
 *   The secret and the token never are. A secret error is looked for in every code that was read, not just the five logged.
 * - An answer that is not a clear yes or no: a body that can't be read is logged as a failed request, and not as bad JSON;
 *   a 200 answer with no error code at all is logged as "no clear answer", then refused. A refusal with a code is routine.
 */
async function checkTurnstile(token: string, secret: string, fetchImpl: typeof fetch): Promise<BotCheck> {
  try {
    // The visitor's address is deliberately not sent (`remoteip` is optional)
    const response = await fetchImpl(TURNSTILE_URL, {
      method: 'POST',
      body: new URLSearchParams({ secret, response: token }),
      signal: AbortSignal.timeout(TURNSTILE_TIMEOUT_MS),
    });
    const answer = await readTurnstileAnswer(response);
    const codes = answer?.codes ?? [];
    // Looked for in every code that was read, not only in the few that are logged
    if (codes.some((code) => SECRET_ERROR_CODES.includes(code))) {
      console.error(`Turnstile refused the TURNSTILE_SECRET (HTTP ${response.status}: ${logCodes(codes)}). Set it again with: npx wrangler secret put TURNSTILE_SECRET`);
      return 'unavailable';
    }
    if (!response.ok) {
      console.error(`Turnstile answered HTTP ${response.status}${codes.length > 0 ? `: ${logCodes(codes)}` : ''}`);
      return 'unavailable';
    }
    if (answer === null) {
      console.error(`Turnstile answered HTTP ${response.status} with something that is not JSON`);
      return 'unavailable';
    }
    if (answer.success) return 'pass';
    if (codes.includes('internal-error')) {
      console.error(`Turnstile reported an internal error (HTTP ${response.status}: ${logCodes(codes)})`);
      return 'unavailable';
    }
    // A refusal with a code (a bad or used-up token) is routine. One with no code at all is not a clear answer: say so.
    if (codes.length === 0) console.error(`Turnstile gave no clear answer (HTTP ${response.status}, no error code)`);
    return 'fail';
  } catch {
    console.error('Turnstile request failed or timed out');
    return 'unavailable';
  }
}

/**
 * Handles one request from the app.
 *
 * Robustness / pitfalls guarded against:
 * - A report that is sent twice (a lost answer, a retry from the app's outbox): the report id is looked up in KV before
 *   anything else is spent, and written after the issue exists, so a retry after success is normally answered "ok" without
 *   a second issue. KV is eventually consistent: a write can take about a minute to reach other Cloudflare locations, so a
 *   retry within that time that lands elsewhere can still open a second issue. The id is also in the issue itself, so the
 *   rare duplicate can be recognised and closed.
 * - The id is written only AFTER GitHub accepted the issue. If it were written first, a failed GitHub call would make
 *   every retry look like success and the report would be lost. A duplicate issue is cheap, a lost report is not.
 * - Two requests with the same id at the same moment can still both pass the KV check (KV is eventually consistent, and
 *   GitHub offers no idempotency key). That is accepted and tested as a known limitation, see index.test.ts.
 * - A lost answer after success: the app can't tell and keeps the report; its retry uses the same id (see above).
 * - A GitHub call that times out, drops, or answers 5xx may or may not have created the issue. The answer is then 504
 *   "upstream-unknown" (the app says it can't tell whether the report arrived), never "ok" and never a plain failure, so the
 *   app keeps the report and retries; the id in the issue makes a duplicate easy to find. A clear refusal (4xx) is 502.
 * - Other websites using this Worker, oversized bodies, floods and bots: the origin list (it only keeps other websites from
 *   using the Worker through a visitor's browser: any other client can send any `Origin`, so it is not access control), a byte
 *   cap that stops reading early, a rate limit per visitor hash, and the Turnstile check before any GitHub call. A limiter, KV or
 *   Turnstile that is down never creates an issue by accident: Turnstile down means "try again later" (502), the limiter
 *   and KV failing open only skips the dedupe and the rate limit, not the bot check.
 * - A wrong `REPO` setting can't send the token anywhere else: it must look like "owner/name" before it goes into a URL.
 * - Secrets and reports in logs: only status codes (and Turnstile's short error codes) are logged, never the token, the secrets, the
 *   text or the visitor's address.
 */
export async function handleRequest(request: Request, env: Env, fetchImpl: typeof fetch = fetch): Promise<Response> {
  const origin = request.headers.get('origin');
  const allowed = origin !== null && allowedOrigins(env).includes(origin);

  // The browser asks first (a "preflight") before it sends JSON from another origin
  if (request.method === 'OPTIONS') {
    if (!allowed) return reply(403, { error: 'origin' }, null);
    return reply(204, null, origin, {
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
      'Access-Control-Max-Age': '86400',
    });
  }
  if (request.method !== 'POST') return reply(405, { error: 'method' }, null, { Allow: 'POST, OPTIONS' });
  if (!allowed) return reply(403, { error: 'origin' }, null);
  if (!(request.headers.get('content-type') ?? '').toLowerCase().startsWith('application/json')) {
    return reply(415, { error: 'content-type' }, origin);
  }

  const raw = await readCapped(request, LIMITS.body);
  if (raw === null) return reply(413, { error: 'too-large' }, origin);

  const parsed = parseReport(raw);
  if (parsed.kind === 'invalid') return reply(400, { error: 'invalid', reason: parsed.reason }, origin);
  if (parsed.kind === 'honeypot') return reply(200, { ok: true }, origin); // looks like success, does nothing
  const report = parsed.report;

  if (!REPO_PATTERN.test(env.REPO ?? '')) {
    console.error('REPO is not set to owner/name');
    return reply(500, { error: 'misconfigured' }, origin);
  }

  // Already an issue: answer "ok" before spending a rate limit slot or a bot check on it. A KV that fails is treated as "not seen".
  try {
    if ((await env.SEEN.get(report.id)) !== null) return reply(200, { ok: true, duplicate: true }, origin);
  } catch {
    console.error('KV read failed');
  }

  try {
    const { success } = await env.LIMITER.limit({ key: await limiterKey(request) });
    if (!success) return reply(429, { error: 'rate-limited' }, origin, { 'Retry-After': '60' });
  } catch {
    console.error('Rate limiter failed');
  }

  const botCheck = await checkTurnstile(report.turnstileToken, env.TURNSTILE_SECRET, fetchImpl);
  if (botCheck === 'fail') return reply(403, { error: 'bot-check' }, origin);
  if (botCheck === 'unavailable') return reply(502, { error: 'bot-check-unavailable' }, origin);

  let created: Response;
  try {
    created = await fetchImpl(`https://api.github.com/repos/${env.REPO}/issues`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.GITHUB_TOKEN}`,
        Accept: 'application/vnd.github+json',
        'Content-Type': 'application/json',
        'User-Agent': 'macrohard-done-bug-reports',
        'X-GitHub-Api-Version': '2022-11-28',
      },
      body: JSON.stringify({ title: makeTitle(report), body: makeBody(report), labels: ['bug-report'] }),
      signal: AbortSignal.timeout(GITHUB_TIMEOUT_MS),
    });
  } catch {
    // A time-out or a dropped connection says nothing about whether GitHub made the issue
    console.error('GitHub request failed or timed out');
    return reply(504, { error: 'upstream-unknown' }, origin);
  }
  if (created.status >= 500) {
    // GitHub's own server errors can also come after the issue was made
    console.error(`GitHub answered ${created.status}`);
    return reply(504, { error: 'upstream-unknown' }, origin);
  }
  if (created.status !== 201) {
    // A clear refusal (bad token, no such repository, rate limit): no issue was made
    console.error(`GitHub answered ${created.status}`);
    return reply(502, { error: 'upstream' }, origin);
  }

  // The issue exists. Remember the id, but a KV that fails now must not turn this success into an error.
  try {
    await env.SEEN.put(report.id, '1', { expirationTtl: SEEN_TTL_SECONDS });
  } catch {
    console.error('KV write failed');
  }
  return reply(200, { ok: true }, origin);
}

export default {
  fetch: (request: Request, env: Env): Promise<Response> => handleRequest(request, env),
};
