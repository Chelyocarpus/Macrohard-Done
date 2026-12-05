/**
 * Sends one report to the bug report Worker and says what became of it.
 *
 * Plain functions over an injected `fetch`, so every outcome can be tested. The Worker is in `worker/`.
 */
import type { BugReport } from './bugReport.ts';

/** Give up on a request after this long. The result is then "unknown", never "failed": the Worker may still have made the issue. */
export const SEND_TIMEOUT_MS = 20_000;

/**
 * What happened to a report. The person is told, and what they wrote stays in the sheet unless it is `sent`.
 * - `sent`: the Worker confirmed it.
 * - `rejected`: the Worker can't use this report as it is (too big, wrong format). Trying again will not help.
 * - `bot-check`: the bot check was refused or ran out (it lasts five minutes). A new check and a new try may work.
 * - `busy`: too many reports from this connection just now.
 * - `offline`: no connection.
 * - `unavailable`: the Worker, or GitHub behind it, is not answering properly. Try later.
 * - `unknown`: no clear answer (a time-out, or an answer that is not the Worker's). The report may have been made.
 */
export type SendOutcome = 'sent' | 'rejected' | 'bot-check' | 'busy' | 'offline' | 'unavailable' | 'unknown';

/**
 * Sends the report. Never throws.
 *
 * Robustness / pitfalls guarded against:
 * - A lost answer or a time-out after the Worker did its work: the outcome is `unknown`, never `sent` and never a plain
 *   failure. The report keeps its `id`, so sending it again normally can't make a second issue (the Worker remembers ids, but
 *   its store can take about a minute to show a new id in another location, so a quick retry can still duplicate).
 * - An answer that is not the Worker's (a hotel's sign-in page, a proxy's error page with status 200): only a 2xx answer
 *   whose JSON says `ok: true` counts as `sent`.
 * - Anonymity: no cookies, no referrer, no stored response (`credentials: 'omit'`, `referrerPolicy: 'no-referrer'`,
 *   `cache: 'no-store'`), and no account or session of any kind, because this function is given only the report.
 * - A hanging connection: the request is cut after SEND_TIMEOUT_MS.
 */
export async function sendReport(
  report: BugReport,
  options: { url: string; fetchImpl?: typeof fetch; timeoutMs?: number; isOnline?: () => boolean },
): Promise<SendOutcome> {
  const fetchImpl = options.fetchImpl ?? fetch;
  let response: Response;
  try {
    response = await fetchImpl(options.url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(report),
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      cache: 'no-store',
      signal: AbortSignal.timeout(options.timeoutMs ?? SEND_TIMEOUT_MS),
    });
  } catch (error) {
    if (error instanceof DOMException && (error.name === 'TimeoutError' || error.name === 'AbortError')) return 'unknown';
    // A network error says nothing about whether the Worker got the report; with no connection it can't have
    const online = options.isOnline ? options.isOnline() : typeof navigator === 'undefined' || navigator.onLine;
    return online ? 'unknown' : 'offline';
  }

  if (response.ok) {
    try {
      const answer = (await response.json()) as { ok?: unknown };
      return answer.ok === true ? 'sent' : 'unknown';
    } catch {
      return 'unknown';
    }
  }
  if (response.status === 400 || response.status === 413 || response.status === 415) return 'rejected';
  if (response.status === 403) return 'bot-check';
  if (response.status === 429) return 'busy';
  // The Worker's 504: its call to GitHub timed out or failed in a way that may have come after the issue was made
  if (response.status === 504) return 'unknown';
  return 'unavailable';
}

/** Sends that are under way, by report id */
const inFlight = new Map<string, Promise<SendOutcome>>();

/**
 * Like `sendReport`, but a second call for a report that is already being sent does not send it again: it waits for the first
 * send and returns the same outcome.
 *
 * Robustness / pitfalls guarded against:
 * - The sheet closed while a send is under way and opened again (the draft, and so the id, comes back): two requests with one id
 *   could then reach the Worker at the same moment, and the Worker can't tell them apart before both have passed its "already
 *   known" check, so both could open an issue. Here the second one joins the first.
 * - A finished send is forgotten at once, so pressing Send again after a failed try sends again.
 */
export function sendReportOnce(report: BugReport, options: Parameters<typeof sendReport>[1]): Promise<SendOutcome> {
  const running = inFlight.get(report.id);
  if (running) return running;
  const started = sendReport(report, options).finally(() => { inFlight.delete(report.id); });
  inFlight.set(report.id, started);
  return started;
}

/** What to tell the person about an outcome. `sent` has its own message in the sheet. */
export function outcomeMessage(outcome: Exclude<SendOutcome, 'sent'>): string {
  switch (outcome) {
    case 'rejected':
      return 'The report could not be sent as it is. Shorten it, or switch off the technical details, and try again.';
    case 'bot-check':
      return 'The human check did not go through. Wait a moment and try again.';
    case 'busy':
      return 'Too many reports were sent from this connection just now. Try again in a minute.';
    case 'offline':
      return 'You seem to be offline. Your report is still here: try again when you are back online.';
    case 'unavailable':
      return 'The report service is not answering right now. Your report is still here: try again later.';
    case 'unknown':
      return 'We could not tell whether the report arrived. It is still here. You can send it again: if it did arrive, it should not be counted twice.';
  }
}
