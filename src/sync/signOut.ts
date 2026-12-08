import { withTimeout } from './withTimeout';

/**
 * Signing out, as a plain function: the Supabase client is passed in, so each failure path is tested (signOut.test.ts).
 *
 * Two kinds:
 * - `local` ends the session on THIS device only. Other devices stay signed in. This is the normal "Sign out".
 * - `global` ends every session of the account, on every device. It is a separate, confirmed action.
 *
 * Robustness / pitfalls guarded against:
 * - Signing out here must not sign out the person's other devices: the client's own default is `global`, so the scope is
 *   always passed explicitly, and the normal button uses `local`.
 * - `local` never depends on the network: the client removes the stored session first and only then tells the server (to
 *   revoke the refresh token). A failed or lost server call is not an error for the person; the device is signed out. The
 *   result is still checked against the client's own state (`getSession`), so "signed out" is only reported when no session
 *   is left. If one is, the answer is "not done" and the person stays signed in, honestly.
 * - `global` needs the server: offline, or a failed request, the client keeps the session and fires no sign-out event. That
 *   is reported as "not done, still signed in" (never as signed out), and nothing is retried on its own: the person
 *   presses again, which is safe because signing out twice is harmless.
 * - A client that cannot be loaded, or a call that throws, is a sentence and "not done", never an exception.
 * - A request that never answers (the browser says online, the network says nothing): each wait is cut off by
 *   `withTimeout`, so the answer is "not done, still signed in" and the person can press again; nothing hangs.
 * - A local sign-out whose session check then fails is "could not confirm" (the session may already be removed), never the untrue "still signed in".
 * - Pressed twice at once: `createSignOutRunner` lets only one run; the same kind of press gets the same answer.
 */
export type SignOutScope = 'local' | 'global';

interface SignOutClient {
  auth: {
    signOut(options: { scope: SignOutScope }): Promise<{ error: { message?: string } | null }>;
    getSession(): Promise<{ data: { session: unknown | null } }>;
  };
}

export interface SignOutDeps {
  getClient: () => Promise<SignOutClient>;
  online: () => boolean;
  /** How long to wait for each request (default `SIGN_OUT_TIMEOUT_MS`) */
  timeoutMs?: number;
}

/** A request that has not answered by now is given up on: the person stays signed in and may try again */
export const SIGN_OUT_TIMEOUT_MS = 15_000;

export type SignOutResult =
  | { done: true; /** false when the server could not be told (the device is signed out anyway) */ serverRevoked: boolean }
  | { done: false; message: string };

export const GLOBAL_OFFLINE_MESSAGE = 'You appear to be offline, so the other devices could not be signed out. You are still signed in. Try again when you are online.';
export const STILL_SIGNED_IN_MESSAGE = 'Could not sign out. You are still signed in on this device. Please try again.';
/** A local sign-out whose result could not be read back: the session may already be gone, so "still signed in" would be untrue */
export const UNCONFIRMED_MESSAGE = 'Could not confirm the sign-out. Press Sign out again to finish it.';
export const SIGN_OUT_RUNNING_MESSAGE = 'A sign-out is already running. Wait a moment, then try again.';
export const GLOBAL_FAILED_MESSAGE = 'Could not sign out of all devices. Nothing was changed and you are still signed in. Please try again.';

export async function performSignOut(deps: SignOutDeps, scope: SignOutScope): Promise<SignOutResult> {
  const limit = deps.timeoutMs ?? SIGN_OUT_TIMEOUT_MS;
  if (scope === 'global' && !deps.online()) return { done: false, message: GLOBAL_OFFLINE_MESSAGE };
  let client: SignOutClient;
  try {
    client = await withTimeout(deps.getClient(), limit);
  } catch {
    return { done: false, message: STILL_SIGNED_IN_MESSAGE };
  }
  let failed: boolean;
  try {
    const { error } = await withTimeout(client.auth.signOut({ scope }), limit);
    failed = !!error;
  } catch {
    failed = true;
  }
  // The client's own state is the authority on whether this device is signed out now
  let stillSignedIn: boolean;
  try {
    stillSignedIn = !!(await withTimeout(client.auth.getSession(), limit)).data.session;
  } catch {
    return { done: false, message: scope === 'global' ? GLOBAL_FAILED_MESSAGE : UNCONFIRMED_MESSAGE };
  }
  if (stillSignedIn) return { done: false, message: scope === 'global' ? GLOBAL_FAILED_MESSAGE : STILL_SIGNED_IN_MESSAGE };
  return { done: true, serverRevoked: !failed };
}

/** A sign-out event within this long of the person's own sign-out is theirs, not a surprise */
export const OWN_SIGN_OUT_WINDOW_MS = 10_000;

/**
 * Should a sign-out event be explained to the person ("You were signed out")? Only when they WERE signed in and did not just
 * press Sign out themselves. Another window or device signing out, or a session that expired or was revoked, is explained,
 * so the screen never flips to "Sign in" without a reason. The page opening with no session is not a sign-out at all.
 */
export function shouldExplainSignOut(input: { wasSignedIn: boolean; now: number; ownSignOutAt: number | null; ownSignOutRunning?: boolean }): boolean {
  if (!input.wasSignedIn || input.ownSignOutRunning) return false; // the person's own sign-out may take longer than the window (a slow global one)
  return input.ownSignOutAt === null || input.now - input.ownSignOutAt > OWN_SIGN_OUT_WINDOW_MS || input.now < input.ownSignOutAt;
}


export interface SignOutRunner {
  /** Signs out; resolves with a message only when it did not sign out. A press during a running sign-out gets the SAME answer. */
  run(scope: SignOutScope): Promise<string | null>;
  isRunning(): boolean;
  /** When the person last pressed Sign out here, or null (none, or it failed, or a new session began since) */
  ownSignOutAt(): number | null;
  /** Forget the person's own sign-out (a new session started): a later sign-out is not theirs */
  forgetOwn(): void;
}

/**
 * Runs one sign-out at a time for the store, and remembers when the person did it themselves.
 *
 * Robustness / pitfalls guarded against:
 * - Pressed twice: the second call shares the first's promise, so there is ONE request and BOTH callers get the real result.
 *   A failed first one is never reported to the second as success. The OTHER kind of sign-out while one runs is refused with
 *   a sentence (never given the first's answer: a finished local sign-out is not a sign-out of all devices).
 * - The running state is cleared in `finally`, also when the request throws or times out, so a failed sign-out can be tried
 *   again without reloading.
 * - A failed sign-out is not "the person's own sign-out" afterwards: `ownSignOutAt` is cleared on failure, so a session that
 *   later ends elsewhere within the window is still explained. A new session clears it too (`forgetOwn`).
 */
export function createSignOutRunner(deps: SignOutDeps, onSignedOut: () => void, now: () => number = Date.now): SignOutRunner {
  let running: Promise<string | null> | null = null;
  let runningScope: SignOutScope | null = null;
  let ownAt: number | null = null;
  return {
    isRunning: () => running !== null,
    ownSignOutAt: () => ownAt,
    forgetOwn: () => { ownAt = null; },
    run(scope) {
      // The same kind of press shares the running answer; a DIFFERENT kind is not given it (a local sign-out succeeding must
      // not look like "signed out everywhere")
      if (running) return runningScope === scope ? running : Promise.resolve(SIGN_OUT_RUNNING_MESSAGE);
      runningScope = scope;
      ownAt = now();
      const mine = (async () => {
        try {
          const result = await performSignOut(deps, scope);
          if (!result.done) { ownAt = null; return result.message; }
          ownAt = now();
          onSignedOut();
          return null;
        } catch {
          ownAt = null;
          return scope === 'global' ? GLOBAL_FAILED_MESSAGE : STILL_SIGNED_IN_MESSAGE;
        } finally {
          running = null;
          runningScope = null;
        }
      })();
      running = mine;
      return mine;
    },
  };
}
