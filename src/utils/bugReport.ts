/**
 * Anonymous bug reports: what the app puts in one, and what the person sees before it is sent.
 *
 * Pure (no network, no stores, no DOM), so it can be unit-tested. `bugReportSend.ts` sends it, and the Worker in `worker/`
 * turns it into a GitHub issue. A test (bugReport.test.ts) runs what this file builds through the Worker's own reader, so the
 * two can't drift apart.
 *
 * What a report holds: the person's own words, and (if they leave it on) a few facts about the app: version, which screen,
 * browser and system family, window size rounded to 50 px, theme, density, installed or not, online or not, and for a crash the
 * error message and stack. It never holds task or list names, notes, tags, ids, the address of the page, an account, a profile,
 * or anything from the sync account. The person sees all of it before sending.
 *
 * Robustness / pitfalls guarded against:
 * - Private data in an error: a crash message or stack can contain an address with an id in it (`#/list/<id>`), an e-mail
 *   address, a user name in a file path, or a link with a query. `scrubError` removes each of those. It can NOT know that an
 *   error message happens to quote a task title, so the sheet shows the exact text before sending and has a switch to leave the
 *   technical details out.
 * - Fingerprinting: the browser and system are named by family and major version only, and the window size is rounded to 50 px.
 * - Oversized input: every field is cut to the same maximum the Worker enforces (`REPORT_LIMITS`; a test compares them).
 * - Identity: a report has no account, profile or contact field. Contact details would be published in the public issue.
 */

/** The same numbers as `LIMITS` in worker/src/report.ts. A test checks that they match. */
export const REPORT_LIMITS = {
  /** What the person writes, in characters */
  text: 2_000,
  /** One technical detail, in characters */
  detail: 200,
  /** An error's stack, in characters */
  stack: 1_500,
} as const;

/** The technical details, named as the Worker expects them */
export interface ReportDetails {
  app?: string;
  view?: string;
  browser?: string;
  os?: string;
  viewport?: string;
  theme?: string;
  density?: string;
  installed?: string;
  online?: string;
  error?: string;
  stack?: string;
}

/** What goes over the wire (version 1). `website` is the hidden field a person never fills in; a bot does. */
export interface BugReport {
  v: 1;
  id: string;
  text: string;
  details?: ReportDetails;
  turnstileToken: string;
  website: '';
}

/** An error the app caught, as far as the report needs it */
export interface ReportError {
  message: string;
  stack?: string;
}

/** What the app knows about itself when a report is made (collected where it is made, so this file stays pure) */
export interface ReportEnvironment {
  appVersion: string;
  /** The screen's name only: `my-day`, `list`, `settings`, ... never an id */
  view: string;
  userAgent: string;
  viewportWidth: number;
  viewportHeight: number;
  darkMode: boolean;
  density: string;
  installed: boolean;
  online: boolean;
}

function truncate(text: string, max: number): string {
  const chars = Array.from(text);
  return chars.length <= max ? text : `${chars.slice(0, max - 1).join('')}…`;
}

/**
 * Characters that are never wanted in a report: control codes, invisible characters and text-direction overrides.
 * The SAME rule as `isUnsafe` in worker/src/report.ts: the Worker removes them, so the preview must not show them, or it would
 * not be "exactly what will be sent". bugReport.test.ts compares the two rules character by character.
 */
function isUnsafe(code: number): boolean {
  return (
    code <= 0x08 || code === 0x0b || code === 0x0c || (code >= 0x0e && code <= 0x1f) ||
    (code >= 0x7f && code <= 0x9f) ||
    (code >= 0x200b && code <= 0x200f) ||
    code === 0x2028 || code === 0x2029 ||
    (code >= 0x202a && code <= 0x202e) ||
    (code >= 0x2060 && code <= 0x2069) ||
    code === 0xfeff
  );
}

function stripUnsafe(text: string): string {
  let out = '';
  for (const char of text) {
    if (!isUnsafe(char.codePointAt(0) ?? 0)) out += char;
  }
  return out;
}

/** Several lines, cleaned the way the Worker cleans them (same result as `cleanText` in worker/src/report.ts) */
export function cleanText(text: string): string {
  return stripUnsafe(text.replace(/\r\n?/g, '\n')).trim();
}

/** One line, cleaned the way the Worker cleans it (same result as `cleanLine` in worker/src/report.ts) */
export function cleanLine(text: string): string {
  return stripUnsafe(text).replace(/\s+/g, ' ').trim();
}

function oneLine(text: string): string {
  return cleanLine(text);
}

/** "Chrome 131" and "Windows", from the browser's own description. Family and major version only. */
export function describeBrowser(userAgent: string): { browser: string; os: string } {
  const major = (pattern: RegExp): string => pattern.exec(userAgent)?.[1] ?? '';
  const named = (name: string, version: string): string => (version ? `${name} ${version}` : name);

  let browser = 'Other';
  if (/Edg(?:e|A|iOS)?\//.test(userAgent)) browser = named('Edge', major(/Edg(?:e|A|iOS)?\/(\d+)/));
  else if (/OPR\/|Opera/.test(userAgent)) browser = named('Opera', major(/OPR\/(\d+)/));
  else if (/Firefox\/|FxiOS\//.test(userAgent)) browser = named('Firefox', major(/(?:Firefox|FxiOS)\/(\d+)/));
  else if (/Chrome\/|CriOS\//.test(userAgent)) browser = named('Chrome', major(/(?:Chrome|CriOS)\/(\d+)/));
  else if (/Safari\//.test(userAgent) && /Version\//.test(userAgent)) browser = named('Safari', major(/Version\/(\d+)/));

  let os = 'Other';
  if (/Windows/.test(userAgent)) os = 'Windows';
  else if (/Android/.test(userAgent)) os = 'Android';
  else if (/iPhone|iPad|iPod/.test(userAgent)) os = 'iOS';
  else if (/CrOS/.test(userAgent)) os = 'ChromeOS';
  else if (/Mac OS X|Macintosh/.test(userAgent)) os = 'macOS';
  else if (/Linux|X11/.test(userAgent)) os = 'Linux';

  return { browser, os };
}

/**
 * Takes the parts out of an error's text that could say who someone is or what they have: links lose their query and
 * address hash (`#/list/<id>`), e-mail addresses, ids and the user name in a file path are replaced.
 * It can't know that a message quotes a task title; that is why the person reads the text before it is sent.
 */
export function scrubError(text: string, max: number): string {
  const scrubbed = text
    .replace(/https?:\/\/[^\s)'"<>]+/g, (link) => {
      // A stack frame ends in `:line:column`, which is the useful part. It sits behind the query (`a.js?v=1:10:5`), so
      // it is set aside first, and put back after the query and hash are gone.
      const position = /(?::\d+){1,2}$/.exec(link)?.[0] ?? '';
      try {
        const url = new URL(position ? link.slice(0, -position.length) : link);
        return `${url.origin}${url.pathname}${position}`;
      } catch {
        return '<link>';
      }
    })
    .replace(/[^\s@/\\]+@[^\s@/\\]+\.[A-Za-z]{2,}/g, '<email>')
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, '<id>')
    // The user name can hold spaces ("Jane Doe"): up to five words are taken when a path separator follows them. A name at the
    // very end of the text, with nothing after it, stops at the first space.
    .replace(/([\\/]Users[\\/]|[\\/]home[\\/])(?:[^\\/\s:)]+(?: [^\\/\s:)]+){0,4}(?=[\\/])|[^\\/\s:)]+)/g, '$1<user>');
  return truncate(scrubbed, max);
}

function round50(value: number): number {
  return Number.isFinite(value) && value > 0 ? Math.round(value / 50) * 50 : 0;
}

/** The technical details for a report. Only the names the Worker accepts, each cut to its maximum. */
export function buildDetails(environment: ReportEnvironment, error?: ReportError | null): ReportDetails {
  const { browser, os } = describeBrowser(environment.userAgent);
  const details: ReportDetails = {
    app: truncate(oneLine(environment.appVersion), REPORT_LIMITS.detail),
    view: truncate(oneLine(environment.view), REPORT_LIMITS.detail),
    browser,
    os,
    viewport: `${round50(environment.viewportWidth)}x${round50(environment.viewportHeight)}`,
    theme: environment.darkMode ? 'dark' : 'light',
    density: truncate(oneLine(environment.density), REPORT_LIMITS.detail),
    installed: environment.installed ? 'yes' : 'no',
    online: environment.online ? 'yes' : 'no',
  };
  if (error) {
    const message = oneLine(scrubError(error.message, REPORT_LIMITS.detail));
    if (message) details.error = message;
    if (error.stack) {
      const stack = cleanText(scrubError(error.stack, REPORT_LIMITS.stack));
      if (stack) details.stack = stack;
    }
  }
  return details;
}

export type TextProblem = 'empty' | 'too-long';

/** Is what the person wrote fit to send? `length` counts the characters the Worker counts. */
export function checkText(text: string): { ok: boolean; length: number; problem?: TextProblem } {
  const length = text.length;
  // "Empty" the way the Worker sees it: text of only spaces and invisible characters is empty there, and would be refused
  if (cleanText(text) === '') return { ok: false, length, problem: 'empty' };
  if (length > REPORT_LIMITS.text) return { ok: false, length, problem: 'too-long' };
  return { ok: true, length };
}

export interface ReportInput {
  id: string;
  text: string;
  includeDetails: boolean;
  environment: ReportEnvironment;
  error?: ReportError | null;
}

/** The part of a report the person can read and the part that is sent without a token: everything but the bot check */
export type ReportContent = Pick<BugReport, 'text' | 'details'>;

export function buildContent(input: ReportInput): ReportContent {
  const content: ReportContent = { text: cleanText(input.text) };
  if (input.includeDetails) content.details = buildDetails(input.environment, input.error);
  return content;
}

/** The report as it is sent, once the bot check has given a token */
export function buildReport(input: ReportInput, turnstileToken: string): BugReport {
  return { v: 1, id: input.id, ...buildContent(input), turnstileToken, website: '' };
}

/** Browsers and servers refuse very long addresses; a GitHub "new issue" address stays well under this */
const MAX_ISSUE_ADDRESS = 7_000;

/** A code fence longer than any run of backticks in `text` (and at least three), so `text` can't end the fence */
function fenceFor(text: string): string {
  let longest = 0;
  for (const run of text.match(/`+/g) ?? []) longest = Math.max(longest, run.length);
  return '`'.repeat(Math.max(3, longest + 1));
}

/** `text` in a code fence, where GitHub makes no mention, link or cross-reference */
function fenced(text: string): string {
  const fence = fenceFor(text);
  return `${fence}text\n${text}\n${fence}`;
}

/**
 * The title of a report on GitHub, the same as the Worker makes it: the first line, cut at 80 characters, in a code span.
 * GitHub turns `@name`, `#12` and commit ids in a title into mentions and cross-references, but not inside a code span.
 * Backticks in the text become `'`, so they can't end the span.
 */
export function issueTitle(text: string): string {
  const firstLine = text.split('\n').find((line) => line.trim() !== '') ?? '';
  const snippet = truncate(oneLine(firstLine), 80).replace(/`/g, "'");
  return `Bug report: \` ${snippet} \``;
}

/**
 * The "new issue" page of the repository with the report filled in, for people who would rather report on GitHub.
 * That is NOT anonymous (it needs a GitHub account), and the sheet says so. The text is shortened until the address fits.
 *
 * Robustness / pitfalls guarded against:
 * - Text that pings someone or links an issue (`@name`, `#12`) once the person submits the prefilled page: the title is a code
 *   span (see `issueTitle`) and the body is in a code fence longer than any backtick run in it, as in the Worker's issues.
 * - An address too long for browsers and servers: the text is shortened, in rounds, before it is fenced, so the closing
 *   fence is never cut off. The round limit is a safety net; each round keeps four fifths, so the loop ends quickly.
 */
export function githubIssueUrl(repoUrl: string, content: ReportContent): string {
  const start = `${repoUrl}/issues/new?labels=bug-report&title=${encodeURIComponent(issueTitle(content.text))}&body=`;
  let plain = describeReport(content);
  for (let round = 0; round < 40 && start.length + encodeURIComponent(fenced(plain)).length > MAX_ISSUE_ADDRESS; round += 1) {
    plain = truncate(plain, Math.max(2, Math.floor(Array.from(plain).length * 0.8)));
  }
  return start + encodeURIComponent(fenced(plain));
}

/** Everything the report says, as the person reads it in the sheet (the bot check token is not part of what a report says) */
export function describeReport(content: ReportContent): string {
  const lines = [content.text];
  const details = content.details;
  if (details) {
    lines.push('', 'Technical details');
    const order: Array<keyof ReportDetails> = ['app', 'view', 'browser', 'os', 'viewport', 'theme', 'density', 'installed', 'online', 'error'];
    for (const key of order) {
      const value = details[key];
      if (value) lines.push(`${key}: ${value}`);
    }
    if (details.stack) lines.push('stack:', details.stack);
  }
  return lines.join('\n');
}
