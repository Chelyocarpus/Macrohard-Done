/**
 * CHANGELOG.md read as a list of releases, so the app can show what is new. The file follows Keep a Changelog: a heading
 * `## [0.2.8] - 2026-12-03` per release, newest first, each with `###` groups (Added, Changed, Fixed) under it.
 * Plain functions over text, so they are tested without a browser.
 */

export interface ChangelogEntry {
  /** "0.2.8" */
  version: string;
  /** "2026-12-03" */
  date: string;
  /** The markdown under the release heading, without the heading itself */
  body: string;
}

/** At most this many releases are shown at once. Someone away for a long time gets the newest ones and a link to the rest. */
export const MAX_ENTRIES_SHOWN = 10;

// Numbers are limited to 6 digits so a corrupt value can never turn into a huge or imprecise number
const VERSION = /^\d{1,6}\.\d{1,6}\.\d{1,6}$/;
const HEADING = /^## \[(\d{1,6}\.\d{1,6}\.\d{1,6})\] - (\d{4}-\d{2}-\d{2})[ \t]*$/;

/** Is this a plain x.y.z version? */
export function isVersion(value: unknown): value is string {
  return typeof value === 'string' && VERSION.test(value);
}

/** Negative when `a` is older than `b`, positive when newer, 0 when equal. Both must be x.y.z versions. */
export function compareVersions(a: string, b: string): number {
  const left = a.split('.').map(Number);
  const right = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    if (left[i] !== right[i]) return left[i] - right[i];
  }
  return 0;
}

/**
 * Removes a blank line between two bullets. Markdown turns such a list into paragraphs (the bullet ends up alone on its
 * own line), and a stray blank line is an easy slip when a changelog is edited by hand. Only top-level bullets that are
 * directly followed by another bullet are touched, so a paragraph before a list keeps its gap.
 */
function tightenBullets(body: string): string {
  return body.replace(/^(- .*)\n[ \t]*\n(?=- )/gm, '$1\n');
}

/**
 * Splits the changelog into releases, in the order of the file. Lines that are not under a release heading (the intro)
 * are dropped, and a `##` line inside a code block is not mistaken for a heading. A text that is not a changelog (an HTML
 * error page, an empty file) gives an empty list.
 */
export function parseChangelog(text: string): ChangelogEntry[] {
  const entries: ChangelogEntry[] = [];
  let current: { version: string; date: string; lines: string[] } | null = null;
  let inCode = false;

  const finish = () => {
    if (current) entries.push({ version: current.version, date: current.date, body: tightenBullets(current.lines.join('\n').trim()) });
    current = null;
  };

  for (const line of text.split(/\r?\n/)) {
    if (/^\s*(```|~~~)/.test(line)) inCode = !inCode;
    if (!inCode) {
      const heading = HEADING.exec(line);
      if (heading) {
        finish();
        current = { version: heading[1], date: heading[2], lines: [] };
        continue;
      }
      if (line.startsWith('## ')) { // some other second-level heading (a link list at the end, for example) ends the release
        finish();
        continue;
      }
    }
    current?.lines.push(line);
  }
  finish();
  return entries;
}

/**
 * The releases after `after` (not including it) up to `upTo` (including it, when given), newest first. Used for "since you
 * last visited" (`after` is the version last seen, `upTo` the running one) and for "what the update brings" (no `upTo`).
 * A release with an empty body has nothing to tell and is left out.
 */
export function entriesSince(entries: readonly ChangelogEntry[], after: string, upTo?: string): ChangelogEntry[] {
  return entries
    .filter((entry) => entry.body !== '' && compareVersions(entry.version, after) > 0 && (upTo === undefined || compareVersions(entry.version, upTo) <= 0))
    .sort((a, b) => compareVersions(b.version, a.version));
}

/** The release date as a local date (not midnight UTC, which would read as the day before in some time zones) */
export function entryDate(entry: ChangelogEntry): Date {
  const [year, month, day] = entry.date.split('-').map(Number);
  return new Date(year, month - 1, day);
}
