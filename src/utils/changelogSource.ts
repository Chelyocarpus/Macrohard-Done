/** Where the changelog text comes from: this build (works offline) or the server (what a newer build contains). */
import { CHECK_TIMEOUT_MS } from './updateWatch.ts';

/** A changelog longer than this is not read (the real one is about 45 000 characters) */
export const MAX_CHANGELOG_CHARS = 500_000;

/** The changelog this build was made with. A separate chunk, loaded only when a dialog needs it. */
export async function loadBundledChangelog(): Promise<string> {
  return (await import('../../CHANGELOG.md?raw')).default;
}

/**
 * Reads the changelog of the build that is on the server now (`changelog.md`, written next to `version.json`).
 *
 * Robustness / pitfalls guarded against:
 * - Offline, a server error, a 404 (a deployment older than this feature), or no answer within `timeoutMs` (the body counts
 *   too): the result is null ("unknown"), never an error and never a guess.
 * - The request skips the browser's own cache, so an old copy can't hide the newest release notes.
 * - A reply bigger than `MAX_CHANGELOG_CHARS` is refused (null), so a wrong file can't fill memory or the screen.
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
    const text = await response.text();
    return text.length > MAX_CHANGELOG_CHARS ? null : text;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
