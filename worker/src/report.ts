/**
 * What a bug report is, how the Worker reads one, and how it is written into a GitHub issue.
 *
 * Pure (no network, no Cloudflare types), so it can be unit-tested with the rest of the app's tests.
 *
 * The app sends a small JSON object; the Worker never trusts it. Everything here is strict about shape and size, and
 * turns the text into something that is safe to publish in a public issue: inside a code fence, so no link, image,
 * `@mention` or `owner/repo#1` cross-reference in it is active, and without invisible or direction-changing characters.
 *
 * Robustness / pitfalls guarded against:
 * - Oversized or hostile input: every field has a maximum length (`LIMITS`), an unknown version, a bad id or a missing
 *   field is `invalid`, and unknown detail names are dropped, so the issue can only contain what this file allows.
 * - Spam bots: a filled-in hidden `website` field is `honeypot`. The caller answers "ok" and does nothing, so a bot
 *   learns nothing from the answer.
 * - Markdown injection (pinging people with `@name`, links to other sites, a fake "closes #1"): the person's text goes
 *   inside a code fence that is longer than any run of backticks in the text, so the text can't close it early.
 * - Invisible and direction-changing characters (zero-width, right-to-left overrides, control codes) are removed, so a
 *   title or text can't read differently from what it says.
 * - Retries: the report `id` is a UUID made by the app, written into the issue, so a repeated report can be found.
 */

/** Maximum sizes. The app keeps to the same numbers (src/utils/bugReport.ts), and a test checks that they match. */
export const LIMITS = {
  /** The whole request body, in bytes. The largest report the app can build, with text in characters that take 3 or 4 bytes,
   *  is about 15 KB (a test checks it stays under this), so this leaves room. */
  body: 24_000,
  /** What the person wrote, in characters */
  text: 2_000,
  /** The issue title, in characters */
  title: 80,
  /** One technical detail, in characters */
  detail: 200,
  /** An error's stack, in characters */
  stack: 1_500,
  /** A Turnstile token (Cloudflare documents 2048 as the maximum) */
  token: 2_048,
} as const;

/** The technical details the app may send, in the order they are written. Anything else is dropped. */
export const DETAIL_KEYS = ['app', 'view', 'browser', 'os', 'viewport', 'theme', 'density', 'installed', 'online', 'error', 'stack'] as const;
export type DetailKey = (typeof DETAIL_KEYS)[number];

export interface Report {
  id: string;
  text: string;
  /** Name and value, in the order of DETAIL_KEYS; empty when the person left technical details out */
  details: Array<[DetailKey, string]>;
  turnstileToken: string;
}

export type ParseResult =
  | { kind: 'ok'; report: Report }
  | { kind: 'honeypot' }
  | { kind: 'invalid'; reason: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function invalid(reason: string): ParseResult {
  return { kind: 'invalid', reason };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Characters that are never wanted in a report: control codes, invisible characters, and text-direction overrides */
function isUnsafe(code: number): boolean {
  return (
    code <= 0x08 || code === 0x0b || code === 0x0c || (code >= 0x0e && code <= 0x1f) || // control codes (tab, line feed and carriage return are handled apart)
    (code >= 0x7f && code <= 0x9f) || // delete and the C1 controls
    (code >= 0x200b && code <= 0x200f) || // zero-width characters and direction marks
    code === 0x2028 || code === 0x2029 || // line and paragraph separators
    (code >= 0x202a && code <= 0x202e) || // embedding and override of the text direction
    (code >= 0x2060 && code <= 0x2069) || // word joiner, invisible operators, isolates
    code === 0xfeff // byte order mark / zero-width no-break space
  );
}

function stripUnsafe(text: string): string {
  let out = '';
  for (const char of text) {
    if (!isUnsafe(char.codePointAt(0) ?? 0)) out += char;
  }
  return out;
}

/** Several lines: unwanted characters removed, line endings made `\n`, blank space at both ends trimmed */
export function cleanText(text: string): string {
  return stripUnsafe(text.replace(/\r\n?/g, '\n')).trim();
}

/** One line: like cleanText, with every run of white space (new lines too) made one space */
export function cleanLine(text: string): string {
  return stripUnsafe(text).replace(/\s+/g, ' ').trim();
}

function truncate(text: string, max: number): string {
  const chars = Array.from(text);
  return chars.length <= max ? text : `${chars.slice(0, max - 1).join('')}…`;
}

/**
 * Reads the request body. The body is data from the open internet: it is checked, never trusted.
 * `kind: 'honeypot'` is a bot that filled in the field no person can see.
 */
export function parseReport(raw: string): ParseResult {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return invalid('The body is not JSON.');
  }
  if (!isRecord(data)) return invalid('The body is not an object.');

  // Checked first and answered as success, so a bot can't tell it was caught
  if (typeof data.website === 'string' && data.website !== '') return { kind: 'honeypot' };

  if (data.v !== 1) return invalid('Unsupported version.');
  if (typeof data.id !== 'string' || !UUID.test(data.id)) return invalid('The id is not a UUID.');

  if (typeof data.text !== 'string' || data.text.length > LIMITS.text) return invalid('The text is missing or too long.');
  const text = cleanText(data.text);
  if (text === '') return invalid('The text is empty.');

  if (typeof data.turnstileToken !== 'string' || data.turnstileToken === '' || data.turnstileToken.length > LIMITS.token) {
    return invalid('The bot check token is missing or too long.');
  }

  const details: Report['details'] = [];
  if (data.details !== undefined && data.details !== null) {
    if (!isRecord(data.details)) return invalid('The details are not an object.');
    for (const key of DETAIL_KEYS) {
      const value = data.details[key];
      if (typeof value !== 'string' && typeof value !== 'boolean' && typeof value !== 'number') continue;
      const asText = String(value);
      const clean = key === 'stack' ? truncate(cleanText(asText), LIMITS.stack) : truncate(cleanLine(asText), LIMITS.detail);
      if (clean !== '') details.push([key, clean]);
    }
  }

  return { kind: 'ok', report: { id: data.id.toLowerCase(), text, details, turnstileToken: data.turnstileToken } };
}

/** A code fence longer than any run of backticks in `text` (and at least three), so `text` can't end the fence */
export function fenceFor(text: string): string {
  let longest = 0;
  for (const run of text.match(/`+/g) ?? []) longest = Math.max(longest, run.length);
  return '`'.repeat(Math.max(3, longest + 1));
}

function fenced(text: string): string {
  const fence = fenceFor(text);
  return `${fence}text\n${text}\n${fence}`;
}

/**
 * "Bug report: `<first line of what was written>`", on one line. The first line is cut at LIMITS.title characters and
 * set in a code span: GitHub turns `@name`, `#12`, `owner/repo#12` and commit ids in a title into mentions and
 * cross-references, but never inside a code span. Backticks in the text become `'`, so the span can't be ended early
 * and the title stays short (GitHub allows 256 characters).
 */
export function makeTitle(report: Report): string {
  const firstLine = report.text.split('\n').find((line) => line.trim() !== '') ?? '';
  const snippet = truncate(cleanLine(firstLine), LIMITS.title).replace(/`/g, "'");
  return `Bug report: \` ${snippet} \``;
}

/** The issue text: what the person wrote and the technical details, each in a code fence, and the report id */
export function makeBody(report: Report): string {
  const parts = ['_Sent anonymously from the report form in the app._', '', fenced(report.text)];
  if (report.details.length > 0) {
    const lines = report.details.map(([key, value]) => (key === 'stack' ? `stack:\n${value}` : `${key}: ${value}`));
    parts.push('', '**Technical details**', '', fenced(lines.join('\n')));
  }
  parts.push('', `Report ID: \`${report.id}\``);
  return parts.join('\n');
}
