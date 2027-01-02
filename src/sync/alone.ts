/** A window that holds the lock this long is stuck */
const LOCK_WAIT_MS = 30_000;

/**
 * Runs `work` while no other window of the app syncs this profile, as far as the browser can arrange that.
 *
 * Without the lock (an old browser, a stuck window) the work runs all the same. No data is lost then: the account refuses a save
 * that is behind, and a record of the last sync that does not match its note is not used. What can happen is that something deleted
 * on another device comes back, as after any lost record (see syncEngine.ts).
 */
export async function alone<T>(profileId: string, work: () => Promise<T>): Promise<T> {
  if (!('locks' in navigator)) return work();
  let begun = false;
  try {
    return await navigator.locks.request(`macrohard-done-sync:${profileId}`, { signal: AbortSignal.timeout(LOCK_WAIT_MS) }, () => {
      begun = true;
      return work();
    });
  } catch (error) {
    if (begun) throw error;
    return work();
  }
}
