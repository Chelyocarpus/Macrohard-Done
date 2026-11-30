/**
 * Notices that a newer version of the app has been published while a tab is still open, so the tab can offer a reload
 * instead of running old code next to files from the new release.
 *
 * The build writes `version.json` (`{ "id": "..." }`) and gives the app the same id (see vite.config.ts). The tab
 * asks for that file now and then; a different id means a newer build. Plain functions with injected pieces, so the
 * behaviour can be tested without a browser.
 */

/** At most one check this often, however many times the tab is shown or comes back online */
export const MIN_CHECK_INTERVAL_MS = 5 * 60 * 1000;

/** A check that takes longer than this is given up on (the next trigger tries again) */
export const CHECK_TIMEOUT_MS = 10_000;

/** Reads the build id out of a version.json body. Anything else (an HTML error page, a number, an empty id) gives null. */
export function parseBuildId(value: unknown): string | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const id = (value as Record<string, unknown>).id;
  return typeof id === 'string' && id.length > 0 && id.length <= 100 ? id : null;
}

/**
 * Asks the server which build is current.
 *
 * Robustness / pitfalls guarded against:
 * - Offline, a server error, a 404 (an older deployment without the file), a page that is not JSON, or no answer within
 *   `CHECK_TIMEOUT_MS`: the result is null ("unknown"), never an error and never a guess that a new version exists.
 * - The request skips the browser's own cache, so an old copy of the file can't hide a release.
 */
export async function fetchLatestBuildId(
  url: string,
  fetcher: typeof fetch = fetch,
  timeoutMs: number = CHECK_TIMEOUT_MS,
): Promise<string | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetcher(url, { cache: 'no-store', signal: controller.signal });
    if (!response.ok) return null;
    return parseBuildId(await response.json());
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export interface UpdateWatcher {
  /** Looks for a newer version now, unless one was just looked for. Never throws. */
  check: () => Promise<void>;
}

/**
 * Builds the checker.
 *
 * Robustness / pitfalls guarded against:
 * - Many triggers in a short time (tab switches, flaky connection): checks are at least `minIntervalMs` apart, and a
 *   check that is still running is not started a second time, so the server is never hit in a burst.
 * - An unknown answer (offline, error): nothing is announced, and the next trigger asks again. The time of the check is
 *   still recorded, so a broken connection is not retried on every trigger either.
 * - The message is announced once per page load: after "Reload" the new page starts fresh, and a person who closed the
 *   message is not nagged again.
 * - A build id that equals the running one, or an empty running id (a development server), announces nothing.
 */
export function createUpdateWatcher(options: {
  running: string;
  fetchLatest: () => Promise<string | null>;
  onNewVersion: () => void;
  now?: () => number;
  minIntervalMs?: number;
}): UpdateWatcher {
  const { running, fetchLatest, onNewVersion } = options;
  const now = options.now ?? Date.now;
  const minIntervalMs = options.minIntervalMs ?? MIN_CHECK_INTERVAL_MS;
  let lastCheck = Number.NEGATIVE_INFINITY;
  let inFlight = false;
  let announced = false;

  return {
    check: async () => {
      if (announced || inFlight || !running) return;
      const start = now();
      if (start - lastCheck < minIntervalMs) return;
      inFlight = true;
      lastCheck = start;
      try {
        const latest = await fetchLatest();
        if (latest !== null && latest !== running && !announced) {
          announced = true;
          onNewVersion();
        }
      } catch {
        // an unknown result: stay quiet, ask again later
      } finally {
        inFlight = false;
      }
    },
  };
}
