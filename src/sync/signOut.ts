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
 * - Pressed twice at once: the caller (syncStore) lets only one run, so there is one request.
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
}

export type SignOutResult =
  | { done: true; /** false when the server could not be told (the device is signed out anyway) */ serverRevoked: boolean }
  | { done: false; message: string };

export const GLOBAL_OFFLINE_MESSAGE = 'You appear to be offline, so the other devices could not be signed out. You are still signed in. Try again when you are online.';
export const STILL_SIGNED_IN_MESSAGE = 'Could not sign out. You are still signed in on this device. Please try again.';
const GLOBAL_FAILED_MESSAGE = 'Could not sign out of all devices. Nothing was changed and you are still signed in. Please try again.';

export async function performSignOut(deps: SignOutDeps, scope: SignOutScope): Promise<SignOutResult> {
  if (scope === 'global' && !deps.online()) return { done: false, message: GLOBAL_OFFLINE_MESSAGE };
  let client: SignOutClient;
  try {
    client = await deps.getClient();
  } catch {
    return { done: false, message: STILL_SIGNED_IN_MESSAGE };
  }
  let failed: boolean;
  try {
    const { error } = await client.auth.signOut({ scope });
    failed = !!error;
  } catch {
    failed = true;
  }
  // The client's own state is the authority on whether this device is signed out now
  let stillSignedIn: boolean;
  try {
    stillSignedIn = !!(await client.auth.getSession()).data.session;
  } catch {
    return { done: false, message: scope === 'global' ? GLOBAL_FAILED_MESSAGE : STILL_SIGNED_IN_MESSAGE };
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
