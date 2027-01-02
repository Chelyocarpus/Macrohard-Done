import { alone } from './alone.ts';
import { withTimeout } from './withTimeout.ts';
import { keysFor } from '../utils/profiles.ts';
import type { SyncRecord } from './syncEngine.ts';

/**
 * What this device last saw of each profile on the server (`SyncRecord`), kept in the browser's own database (IndexedDB), because
 * it is as large as the data itself and `localStorage` has no room for a second copy.
 *
 * Losing it is allowed: the engine then compares everything and deletes nothing (see syncEngine.ts). So every failure here (no
 * IndexedDB, a full disk, a database that hangs) only has to be reported, never worked around.
 */
const DATABASE = 'macrohard-done-sync';
const STORE = 'records';
/** A database that another window keeps blocked must not stop syncing for good */
const TIME_LIMIT_MS = 10_000;

function run<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return withTimeout(new Promise<T>((resolve, reject) => {
    const opening = indexedDB.open(DATABASE, 1);
    opening.onupgradeneeded = () => { opening.result.createObjectStore(STORE, { keyPath: 'profileId' }); };
    opening.onerror = () => reject(opening.error ?? new Error('The browser did not open its database.'));
    opening.onsuccess = () => {
      const database = opening.result;
      const fail = (error: unknown) => { database.close(); reject(error instanceof Error ? error : new Error('The browser did not use its database.')); };
      try {
        const transaction = database.transaction(STORE, mode);
        const request = work(transaction.objectStore(STORE));
        // Done when it is written, not when it was asked for
        transaction.oncomplete = () => { database.close(); resolve(request.result); };
        transaction.onabort = () => fail(transaction.error);
      } catch (error) {
        fail(error);
      }
    };
  }), TIME_LIMIT_MS);
}

export const loadSyncRecord = async (profileId: string): Promise<SyncRecord | null> => ((await run('readonly', (store) => store.get(profileId))) as SyncRecord | undefined) ?? null;
export const saveSyncRecord = async (profileId: string, record: SyncRecord): Promise<void> => { await run('readwrite', (store) => store.put({ ...record, profileId })); };
/**
 * Deletes the records of profiles whose data was removed from this browser: nothing of a deleted profile may stay behind.
 *
 * Robustness / pitfalls guarded against:
 * - A record that is still needed: one goes only when its profile has no note of a sync any more (see syncToken.ts). Without that
 *   note the engine would not use it either.
 * - The first sync of a profile in another window, which writes the record a moment before its note: this waits for that sync to end
 *   (as long as `alone` does), and only then looks for the note.
 * - Stopped halfway, or IndexedDB not available: it runs again at the next start.
 */
export async function tidySyncRecords(): Promise<void> {
  try {
    for (const key of await run('readonly', (store) => store.getAllKeys())) {
      const profileId = String(key);
      const unused = () => localStorage.getItem(keysFor(profileId).syncMeta) === null;
      if (unused()) await alone(profileId, async () => { if (unused()) await run('readwrite', (store) => store.delete(key)); });
    }
  } catch { /* see above */ }
}
