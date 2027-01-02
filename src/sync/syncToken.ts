import { STORAGE_KEY, SYNC_META_KEY } from '../utils/storage.ts';
import type { SyncDeps, SyncToken } from './syncEngine.ts';

function read(): SyncToken | null {
  try {
    const { userId, stamp } = JSON.parse(localStorage.getItem(SYNC_META_KEY) ?? 'null') ?? {};
    return typeof userId === 'string' && typeof stamp === 'string' ? { userId, stamp } : null;
  } catch {
    return null;
  }
}

/**
 * The note next to the app's data that says which record of the last sync belongs to it (see `SyncDeps.token`). It lives in the same
 * storage as the data, so both are cleared together, and `forgetSync` removes it when the data is lost or put back.
 *
 * Robustness / pitfalls guarded against:
 * - Another window synced, or removed all data, since `before` was read: nothing is written and the answer is false.
 * - Storage that refuses the write: false, and the engine does not count the sync as remembered.
 */
export const syncToken: SyncDeps['token'] = {
  read,
  replace: (before, next) => {
    try {
      if (read()?.stamp !== before?.stamp || localStorage.getItem(STORAGE_KEY) === null) return false;
      localStorage.setItem(SYNC_META_KEY, JSON.stringify(next));
      return read()?.stamp === next.stamp;
    } catch {
      return false;
    }
  },
};
