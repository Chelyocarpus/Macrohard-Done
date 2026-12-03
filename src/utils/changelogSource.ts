/** Where the changelog text comes from: this build (works offline) or the server (what a newer build contains). */
import { CHECK_TIMEOUT_MS } from './updateWatch.ts';

/** A changelog longer than this is not read (the real one is about 45 000 characters) */
export const MAX_CHANGELOG_CHARS = 500_000;

/** The changelog this build was made with. A separate chunk, loaded only when a dialog needs it. */
export async function loadBundledChangelog(): Promise<string> {
  return (await import('../../CHANGELOG.md?raw')).default;
}

/**
 * Reads a reply as text, but only up to `maxChars`.
 *
 * Robustness / pitfalls guarded against:
 * - A reply that announces a size over the limit (`content-length`) is refused before any of it is read, and its
 *   connection is dropped.
 * - A reply with no announced size, or a wrong one, is read piece by piece. The read stops and the connection is dropped
 *   as soon as the text is past the limit, so memory holds at most the limit plus one piece.
 * - A multi-byte character split between two pieces is decoded whole (streaming decoder).
 * - A reply object without headers or a body stream (a test double, an old browser) is read with `text()` and checked
 *   afterwards. That path is not bounded, but the real `fetch` never takes it.
 * - The caller's timeout aborts the request, which makes the pending read fail: the caller turns that into "unknown".
 * Returns null when the reply is over the limit.
 */
async function readCapped(response: Response, maxChars: number): Promise<string | null> {
  const announced = Number(response.headers?.get('content-length'));
  if (Number.isFinite(announced) && announced > maxChars) {
    void response.body?.cancel().catch(() => {});
    return null;
  }

  if (!response.body) {
    const text = await response.text();
    return text.length > maxChars ? null : text;
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let text = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    text += decoder.decode(value, { stream: true });
    if (text.length > maxChars) {
      await reader.cancel();
      return null;
    }
  }
  text += decoder.decode();
  return text.length > maxChars ? null : text;
}

/**
 * Reads the changelog of the build that is on the server now (`changelog.md`, written next to `version.json`).
 *
 * Robustness / pitfalls guarded against:
 * - Offline, a server error, a 404 (a deployment older than this feature), or no answer within `timeoutMs` (the body counts
 *   too): the result is null ("unknown"), never an error and never a guess.
 * - The request skips the browser's own cache, so an old copy can't hide the newest release notes.
 * - A reply bigger than `MAX_CHANGELOG_CHARS` is refused (null) without reading all of it (see `readCapped`), so a wrong
 *   file can't fill memory or the screen.
 * - A reply that is not a changelog (a host that answers every address with the home page) still comes back as text; the
 *   caller finds no releases in it and treats it as unknown.
 */
export async function fetchServerChangelog(
  url: string,
  fetcher: typeof fetch = fetch,
  timeoutMs: number = CHECK_TIMEOUT_MS,
): Promise<string | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetcher(url, { cache: 'no-store', signal: controller.signal });
    if (!response.ok) return null;
    return await readCapped(response, MAX_CHANGELOG_CHARS);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
