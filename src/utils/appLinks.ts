/**
 * Ways to reach the app from outside it: an add link (`#/add?title=...`) that bookmarklets, Android and iOS Shortcuts and
 * launchers can open, and the share sheet of Android and Windows (the manifest's `share_target`, which opens the app
 * with `?shared_title=...&shared_text=...&shared_url=...`).
 *
 * Pure (no DOM, no stores), so it can be unit-tested. `utils/launchRequest.ts` reads the address when the page loads and
 * `hooks/useAppLinks.ts` carries the request out.
 *
 * What an address can ask for:
 * - `#/add`                          opens the add bar, ready to type (the "New task" shortcut on the app icon)
 * - `#/add?title=Buy milk`           shows that task, and adds it once the person confirms
 * - `#/add?title=Page&url=https://x` the same, with the link in its notes
 * - `#/add?text=Line one\nLine two`  with no title, the first line is the title and the rest goes to the notes
 * Sharing sends the same three parts (title, text, url), so both ways follow the same rules. A share adds at once. An add
 * link asks first, because any web page, message or QR code that knows the app's address can open one.
 *
 * Robustness / pitfalls guarded against:
 * - Text from other apps is never read as quick-add syntax or markup: a shared "#hashtag" or "@name" stays in the title.
 * - Nothing here throws on odd input. A broken %-escape, a 1 MB value, control characters or an empty value gives a
 *   shortened or ignored request, never an exception or an empty task.
 * - The title fits the 200 characters a task allows. A longer title is cut (never in the middle of an emoji) and its
 *   full text goes to the notes, so nothing that was sent is lost. The notes are capped too.
 * - Android puts the link inside `text` and leaves `url` empty, Windows and Chrome send `url`: a link already in the
 *   title or notes is not written twice.
 * - Only `#/add` is read as an add link (not `#/addendum`, and not someone else's hash such as a sign-in redirect), and
 *   only the share parameters are removed from the address; anything else in it stays.
 */

/** The query names the manifest's `share_target` sends. public/manifest.webmanifest must list the same ones. */
export const SHARE_PARAM_NAMES = { title: 'shared_title', text: 'shared_text', url: 'shared_url' } as const;

/** The query names an add link uses */
const LINK_PARAM_NAMES = { title: 'title', text: 'text', url: 'url' } as const;

/** The longest title a task can have (the store refuses more) */
export const MAX_TITLE_LENGTH = 200;
/** The longest notes an add link or share can create */
export const MAX_NOTES_LENGTH = 5000;
/** How much of an address is read. Anything past it is ignored, so a huge link costs next to nothing. (Room for a long
 * text in a language whose letters take nine characters each when encoded, with the link after it.) */
const MAX_ADDRESS_LENGTH = 100000;
/** The longest single part (title, text or url) that is looked at */
const MAX_PART_LENGTH = 10000;

export type LaunchRequest =
  /** Open the add bar and put the cursor in it */
  | { kind: 'new-task' }
  /** Add this task. `source` says how it arrived: an add link can be opened by anyone who knows the app's address, so it
   * is shown to the person to confirm first; the share sheet is something the person chose to do, so it adds at once. */
  | { kind: 'add-task'; source: TaskSource; title: string; notes?: string };

/** Where an add-task request came from */
export type TaskSource = 'link' | 'share';

interface Parts {
  title?: string | null;
  text?: string | null;
  url?: string | null;
}

/** Cuts a string to at most `max` characters without leaving half of an emoji at the end */
function clip(value: string, max: number): string {
  if (value.length <= max) return value;
  const cut = value.slice(0, max);
  return /[\uD800-\uDBFF]$/.test(cut) ? cut.slice(0, -1) : cut;
}

/** Line breaks and tabs stay; other control characters (which can't be typed and only cause trouble) go */
function cleanPart(value: string | null | undefined): string {
  if (!value) return '';
  const cleaned = clip(value, MAX_PART_LENGTH)
    .replace(/\r\n?/g, '\n')
    .replace(/[^\P{Cc}\n\t]/gu, '')
    .trim();
  // Only invisible characters (zero-width spaces, direction marks) count as empty: they would make a task with no title
  return /[\p{L}\p{N}\p{M}\p{P}\p{S}]/u.test(cleaned) ? cleaned : '';
}

/** The task that title, text and url stand for, or null when they hold nothing to add */
export function taskFromParts(parts: Parts): { title: string; notes?: string } | null {
  const url = cleanPart(parts.url).replace(/\s+/g, ' ');
  const text = cleanPart(parts.text);
  let heading = cleanPart(parts.title);
  let body = text;

  if (!heading) {
    // No title: the first line of the text is the title and the rest is the notes
    const lineEnd = text.indexOf('\n');
    heading = lineEnd === -1 ? text : text.slice(0, lineEnd);
    body = lineEnd === -1 ? '' : text.slice(lineEnd + 1).trim();
    if (!heading) heading = url;
  }
  heading = heading.replace(/\s+/g, ' ').trim();
  if (!heading) return null;

  // A title that is too long is cut, and the whole of it goes to the notes
  if (heading.length > MAX_TITLE_LENGTH) {
    body = body ? `${heading}\n\n${body}` : heading;
    heading = `${clip(heading, MAX_TITLE_LENGTH - 1).trimEnd()}…`;
  }

  // The link goes last and is kept whole: the text before it gives way if the notes are full
  if (url && !heading.includes(url) && !body.includes(url)) {
    const room = MAX_NOTES_LENGTH - url.length - 2;
    body = room > 0 ? `${clip(body, room).trimEnd()}${body ? '\n\n' : ''}${url}` : url;
  }

  const notes = clip(body, MAX_NOTES_LENGTH).trim();
  return notes ? { title: heading, notes } : { title: heading };
}

function requestFromParams(params: URLSearchParams, names: Record<'title' | 'text' | 'url', string>, source: TaskSource): LaunchRequest | null {
  const task = taskFromParts({ title: params.get(names.title), text: params.get(names.text), url: params.get(names.url) });
  return task ? { kind: 'add-task', source, ...task } : null;
}

/** True for `#/add` and `#/add?...` (and nothing else: not `#/addendum`, not `#/add/x`) */
export function isAddHash(hash: string): boolean {
  return hash === '#/add' || hash.startsWith('#/add?');
}

/** What an add link asks for. `#/add` and an add link with nothing usable in it open the add bar; other addresses give null. */
export function parseAddHash(hash: string): LaunchRequest | null {
  if (!isAddHash(hash)) return null;
  const queryStart = hash.indexOf('?');
  const query = queryStart === -1 ? '' : hash.slice(queryStart + 1, queryStart + 1 + MAX_ADDRESS_LENGTH);
  return requestFromParams(new URLSearchParams(query), LINK_PARAM_NAMES, 'link') ?? { kind: 'new-task' };
}

/** True when the address carries anything sent by the share sheet, even if it is empty */
export function hasShareParams(search: string): boolean {
  const params = new URLSearchParams(search.slice(0, MAX_ADDRESS_LENGTH));
  return Object.values(SHARE_PARAM_NAMES).some((name) => params.has(name));
}

/** What the share sheet sent (`?shared_title=...`), or null when nothing usable came with it */
export function parseShareSearch(search: string): LaunchRequest | null {
  return requestFromParams(new URLSearchParams(search.slice(0, MAX_ADDRESS_LENGTH)), SHARE_PARAM_NAMES, 'share');
}

/**
 * Reads a page address. `request` is what it asks for (null: nothing). `cleanedAddress` is the same address without the
 * parts that asked (path, query and hash, ready for `history.replaceState`), or null when there was nothing to remove.
 * A share with nothing usable in it is removed from the address but asks for nothing.
 */
export function readLaunchAddress(href: string): { request: LaunchRequest | null; cleanedAddress: string | null } {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return { request: null, cleanedAddress: null };
  }

  let removed = false;
  let request: LaunchRequest | null = null;

  if (hasShareParams(url.search)) {
    request = parseShareSearch(url.search);
    for (const name of Object.values(SHARE_PARAM_NAMES)) url.searchParams.delete(name);
    removed = true;
  }
  if (isAddHash(url.hash)) {
    request = request ?? parseAddHash(url.hash);
    url.hash = '';
    removed = true;
  }
  return { request, cleanedAddress: removed ? url.pathname + url.search + url.hash : null };
}
