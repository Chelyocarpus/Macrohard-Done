import { readLaunchAddress, type LaunchRequest } from './appLinks.ts';

/** What the address asked for when the page was opened, until it has been carried out (see hooks/useAppLinks.ts) */
let pending: LaunchRequest | null = null;

/**
 * Reads what the address asks for (a share from another app, or an add link) and takes it out of the address.
 * Called once, before the first screen is drawn, so the router (hooks/useRouteSync.ts) never sees the add link and
 * a reload does not repeat the request.
 *
 * Robustness / pitfalls guarded against:
 * - The address is cleaned BEFORE the request is kept, so a reload, or a crash while the page starts, can't add the task
 *   a second time. If the browser refuses to change the address, the request is still carried out (it was asked for) and
 *   a reload may repeat it.
 * - Called twice (a hot reload in development), it does not forget a request that has not been carried out yet.
 * - An address that can't be read gives no request and changes nothing.
 */
export function captureLaunchRequest(): void {
  try {
    const { request, cleanedAddress } = readLaunchAddress(window.location.href);
    if (cleanedAddress !== null) {
      try {
        window.history.replaceState(window.history.state, '', cleanedAddress);
      } catch (error) {
        console.error('Could not clear the link from the address:', error);
      }
    }
    if (request) pending = request;
  } catch (error) {
    console.error('Could not read the address:', error);
  }
}

export function hasPendingLaunchRequest(): boolean {
  return pending !== null;
}

/** Hands over the waiting request, once: a second call gets nothing */
export function takeLaunchRequest(): LaunchRequest | null {
  const request = pending;
  pending = null;
  return request;
}
