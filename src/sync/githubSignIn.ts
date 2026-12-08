/**
 * Starting a GitHub sign-in, and settling the page when the person comes back. The browser, the Supabase client and the
 * clock are passed in, so every failure path is tested without them (githubSignIn.test.ts).
 *
 * Sign-in does NOT start syncing here. A finished sign-in only produces a session; `syncStore`'s one auth listener
 * (INITIAL_SESSION / SIGNED_IN through the start gate) is the only thing that starts sync, same as for email.
 */
import { cleanAuthAddress, buildRedirectUrl, mapAuthError, mapSignInError, OFFLINE_MESSAGE, readAuthReturn, STALE_LINK_MESSAGE, type AuthReturn } from './authFlow.ts';

/** Giving up on the client or Supabase after this long: the answer is then a message, never a button stuck on "Opening GitHub…" */
export const REQUEST_TIMEOUT_MS = 20_000;

/** If the page is still here this long after the redirect was started, the redirect did not happen (blocked, or no browser reaction) */
export const REDIRECT_WAIT_MS = 8_000;

export const STOPPED_MESSAGE = 'GitHub sign-in was stopped because you signed out. Nothing was changed.';
export const BLOCKED_MESSAGE = 'Your browser did not open GitHub. Allow redirects for this site, then try again.';
export const NOT_FINISHED_MESSAGE = 'GitHub sign-in was not finished. You can try again.';
export const BUSY_MESSAGE = 'Please wait, GitHub sign-in is already starting.';
export const SIGN_OUT_FIRST_MESSAGE = 'You are signed in. Sign out first, then choose how to sign in.';
export const NOT_AVAILABLE_MESSAGE = 'GitHub sign-in is not available in this app.';

interface OAuthClient {
  auth: {
    signInWithOAuth(params: { provider: 'github'; options: { redirectTo: string; skipBrowserRedirect: true } }): Promise<{
      data: { url?: string | null } | null;
      error: { message?: string; code?: string } | null;
    }>;
    /** Waits for the saved session to be restored, then says whether there is one */
    getSession?: () => Promise<{ data: { session: unknown | null } }>;
  };
}

export interface GitHubStartDeps {
  enabled: boolean;
  online: () => boolean;
  href: () => string;
  /** The address of the Supabase server; GitHub's page is only opened when the answer points there */
  serverUrl: string | null;
  getClient: () => Promise<OAuthClient>;
  /** False while someone is signed in (the person must sign out first) */
  isSignedOut: () => boolean;
  navigate: (url: string) => void;
  /** Called right before the page moves (and only then): keeps where the person was, so they come back to it */
  beforeNavigate?: () => void;
  redirectWaitMs?: number;
  requestTimeoutMs?: number;
}

export interface GitHubStarter {
  /** Resolves with the message to show. It resolves only when the page did NOT leave (see below). */
  start: () => Promise<string>;
  /** Stops a start that is still waiting (sign-out, or the page coming back from the browser's history). */
  cancel: () => void;
}

/**
 * The start of a GitHub sign-in: asks Supabase for GitHub's address, then moves the page there.
 *
 * Robustness / pitfalls guarded against:
 * - Double click, or a second tab of work: only one start at a time (`active`); a second call returns "please wait" and
 *   asks Supabase for nothing, so only one one-time code is made.
 * - Sign-out (or "page restored from history") while waiting for Supabase: `cancel()` bumps a ticket, and a start that
 *   wakes up with an old ticket does not move the page; it reports that it was stopped. Nothing was changed.
 * - A saved session that is still being restored at page start (the store says "signed out" for a moment): asked of the client
 *   before anything else, so a signed-in person is never sent through a second sign-in.
 * - Someone signed in meanwhile (another tab): checked again right before moving, so two sessions never overlap.
 * - A lost response, or Supabase unreachable: the client throws or returns an error; both become a plain sentence, and
 *   `start` ends (a request that never answers is cut off by `withTimeout`), so the dialog is never stuck busy. No retry here: a second press is a new start with a new code.
 * - An address from Supabase that does not belong to the configured server is never opened.
 * - The redirect blocked, or the page still here after the wait: reported as such. Pressing Back from GitHub restores
 *   this page from the browser's memory; `cancel()` ends the wait so the dialog is usable at once.
 * - Offline: said so before any request.
 * - An address with no web location (opened from a file): no request, a plain sentence.
 */
export function createGitHubStarter(deps: GitHubStartDeps): GitHubStarter {
  let ticket = 0;
  let active = false;
  let wake: (() => void) | null = null;

  return {
    cancel() {
      ticket += 1;
      wake?.();
    },

    async start() {
      if (!deps.enabled) return NOT_AVAILABLE_MESSAGE;
      if (active) return BUSY_MESSAGE;
      if (!deps.isSignedOut()) return SIGN_OUT_FIRST_MESSAGE;
      if (!deps.online()) return OFFLINE_MESSAGE;
      const redirectTo = buildRedirectUrl(deps.href());
      if (!redirectTo) return 'GitHub sign-in needs the app to be opened from a web address.';
      active = true;
      const mine = ++ticket;
      try {
        const limit = deps.requestTimeoutMs ?? REQUEST_TIMEOUT_MS;
        const client = await withTimeout(deps.getClient(), limit);
        if (ticket !== mine) return STOPPED_MESSAGE;
        // A saved session is restored a moment after the page opens; until then "signed out" may only mean "not looked yet"
        const restored = await withTimeout(client.auth.getSession?.() ?? Promise.resolve({ data: { session: null } }), limit);
        if (ticket !== mine) return STOPPED_MESSAGE;
        if (restored.data.session) return SIGN_OUT_FIRST_MESSAGE;
        const { data, error } = await withTimeout(client.auth.signInWithOAuth({ provider: 'github', options: { redirectTo, skipBrowserRedirect: true } }), limit);
        if (ticket !== mine) return STOPPED_MESSAGE;
        if (error) return mapSignInError(error, deps.online());
        const target = safeTarget(data?.url, deps.serverUrl);
        if (!target) return 'The sign-in service gave an unexpected answer. Nothing was changed. Please try again.';
        if (!deps.isSignedOut()) return SIGN_OUT_FIRST_MESSAGE;
        try { deps.beforeNavigate?.(); } catch { /* losing the place must never stop the sign-in */ }
        deps.navigate(target);
        // The page normally leaves now and nothing below matters. If it is still here, say why.
        const outcome = await new Promise<'timeout' | 'cancelled'>((resolve) => {
          const timer = setTimeout(() => resolve('timeout'), deps.redirectWaitMs ?? REDIRECT_WAIT_MS);
          wake = () => { clearTimeout(timer); resolve('cancelled'); };
        });
        return outcome === 'timeout' ? BLOCKED_MESSAGE : NOT_FINISHED_MESSAGE;
      } catch (thrown) {
        return ticket !== mine ? STOPPED_MESSAGE : mapSignInError(thrown, deps.online());
      } finally {
        wake = null;
        active = false;
      }
    },
  };
}

/** Stops waiting after `ms` with a "timed out" error (which becomes the offline sentence); the request itself may still finish */
function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('The request timed out.')), ms);
    work.then((value) => { clearTimeout(timer); resolve(value); }, (error: unknown) => { clearTimeout(timer); reject(error); });
  });
}

/** The address when it is a web address on the Supabase server's own origin, else null */
export function safeTarget(url: string | null | undefined, serverUrl: string | null): string | null {
  if (!url || !serverUrl) return null;
  try {
    const target = new URL(url);
    const server = new URL(serverUrl);
    const web = target.protocol === 'https:' || target.protocol === 'http:';
    return web && target.origin === server.origin ? target.toString() : null;
  } catch {
    return null;
  }
}

export interface ReturnDeps {
  /** What the address said when the page was opened, read before the Supabase client touched it */
  arrival: AuthReturn;
  /** Waits for the client to finish reading the address, then says whether there is a session */
  getSession: () => Promise<{ hasSession: boolean; error?: { message?: string; code?: string } | null }>;
  href: () => string;
  replaceUrl: (url: string) => void;
  online: () => boolean;
}

/**
 * Settles the page after the Supabase client has read the returning address. Returns a plain sentence when the sign-in did
 * not complete (to show in the dialog), or null when it did, or when the address held nothing for us.
 *
 * Robustness / pitfalls guarded against:
 * - A code is "used" only when the client removed it from the address (it does that after a successful exchange). A code
 *   still there means a stale, reused or foreign link (back button, reload of an old address), even if another session
 *   exists: reported, never mistaken for a sign-in.
 * - Tokens, codes and errors are removed from the address in every case, so none stay in the address bar. The client
 *   replaces the current history entry when it succeeds; this does the same for the failure cases (no new entry).
 * - A failure while reading the session is a sentence, not an exception, and never leaves the address dirty.
 * - Nothing here starts sync: the auth listener does, once, for any session.
 */
export async function settleAuthReturn(deps: ReturnDeps): Promise<string | null> {
  if (deps.arrival.kind === 'none') return null;
  let notice: string | null = null;
  try {
    const { hasSession, error } = await deps.getSession();
    const stillThere = readAuthReturn(deps.href());
    if (deps.arrival.kind === 'error') {
      notice = deps.arrival.message ?? mapAuthError({});
    } else if (error) {
      notice = mapSignInError(error, deps.online());
    } else if (stillThere.kind !== 'none' || !hasSession) {
      notice = STALE_LINK_MESSAGE;
    }
  } catch (thrown) {
    notice = mapSignInError(thrown, deps.online());
  }
  const cleaned = cleanAuthAddress(deps.href());
  if (cleaned !== null) {
    try { deps.replaceUrl(cleaned); } catch { /* the address stays; the message above is still shown */ }
  }
  return notice;
}
