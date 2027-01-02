import { parseBackup, MAX_BACKUP_CHARS, type BackupData, type CommitResult } from '../utils/backup.ts';
import { containsAll } from '../utils/windowSync.ts';

/**
 * Cloud sync, the part that decides what to do. It knows nothing about Supabase, the browser or React:
 * everything it touches comes in through `SyncDeps`, so every failure path can be tested with fakes.
 *
 * The whole app data travels as one snapshot (the same JSON an exported backup holds). The cloud keeps a
 * `version` that goes up by one per save. This device remembers the version it last synced (`baseVersion`)
 * and a fingerprint of the data it had then. From those two facts:
 *   - this device changed  = fingerprint(now) differs from `syncedFingerprint`
 *   - the cloud changed    = cloud version differs from `baseVersion`
 * Only one changed: copy it over. Both changed: a conflict, and the person chooses (nothing is merged), unless both now
 * hold the same data: then there is nothing to choose.
 */

/** The largest snapshot this device will upload (the database accepts a little more). */
export const MAX_SNAPSHOT_CHARS = 5_000_000;
/**
 * The same limit counted in bytes: the database limits bytes (8,000,000), and a character can take up to 4 of them
 * (emoji, many non-Latin scripts), so a snapshot under the character limit can still be refused by the cloud.
 */
export const MAX_SNAPSHOT_BYTES = 7_500_000;

/** Too big to upload. The (cheaper) length check settles the clear cases; bytes are only counted when they could matter. */
function exceedsSnapshotLimit(payload: string): boolean {
  if (payload.length > MAX_SNAPSHOT_CHARS || payload.length > MAX_BACKUP_CHARS) return true;
  return payload.length * 4 > MAX_SNAPSHOT_BYTES && new TextEncoder().encode(payload).length > MAX_SNAPSHOT_BYTES;
}

export interface RemoteSnapshot {
  version: number;
  payload: string;
  updatedAt: string;
}

export type PushResult =
  | { ok: true; version: number }
  | { ok: false; reason: 'conflict' }
  /** The cloud answered that it will not take this upload, so it is certain that nothing was saved */
  | { ok: false; reason: 'refused'; message: string };

export interface RemoteStore {
  /** The cloud copy, or null when there is none yet. Throws when the cloud can't be reached. */
  fetch(): Promise<RemoteSnapshot | null>;
  /**
   * Saves `payload` only if the cloud is still at `baseVersion` (null = there must be no copy yet).
   * Returns a conflict when it isn't, and 'refused' when the cloud does not allow it (no rights, no plan).
   * Throws when the outcome is unknown (timeout, lost connection).
   */
  push(payload: string, baseVersion: number | null): Promise<PushResult>;
}

export interface SyncMeta {
  userId: string;
  baseVersion: number | null;
  syncedFingerprint: string | null;
  lastSyncedAt: string | null;
}

export interface SyncDeps {
  remote: RemoteStore;
  loadMeta(): SyncMeta | null;
  saveMeta(meta: SyncMeta): void;
  /** The current local data as backup JSON text */
  exportLocal(): string;
  /**
   * Replaces the local data with the backup (the app's own import).
   * `replacesLocalWork` is true only when the person chose the cloud copy over changes made on this device: then the
   * local data exists nowhere else, so a safety copy must be kept. In every other case the cloud already had what is replaced.
   */
  applyRemote(data: BackupData, options: { replacesLocalWork: boolean }): CommitResult;
  /** No tasks, no custom lists, no tags: nothing here worth keeping over the cloud copy */
  localIsEmpty(): boolean;
  now?(): Date;
}

export type SyncOutcome =
  | { kind: 'up-to-date' | 'pushed' | 'pulled' }
  | { kind: 'conflict'; cloudUpdatedAt: string }
  /** Nothing was changed on either side (or the failure was certain) */
  | { kind: 'error'; message: string }
  /** A change may or may not have gone through; the next sync finds out */
  | { kind: 'unknown'; message: string };

export type ConflictChoice = 'cloud' | 'device';

/** A small, fast, non-cryptographic hash (cyrb53) so two snapshots can be compared without keeping both. */
function hashText(text: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return `${text.length}:${(4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36)}`;
}

/**
 * Identifies the DATA of a snapshot: the export time and the device settings (sidebar, theme) are left out,
 * so exporting twice gives the same fingerprint and a settings tweak doesn't count as a change.
 */
export function fingerprint(payload: string): string {
  try {
    const parsed: unknown = JSON.parse(payload);
    const data = (parsed as { data?: Record<string, unknown> } | null)?.data;
    if (data && typeof data === 'object') {
      const rest = { ...data };
      delete rest.settings;
      return hashText(JSON.stringify(rest));
    }
  } catch { /* fall through: hash the raw text */ }
  return hashText(payload);
}

/** Writes objects with their fields in one order, without the empty ones (null or an empty list, the same as left out) */
function inOneOrder(_key: string, value: unknown): unknown {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([, item]) => item !== null && !(Array.isArray(item) && item.length === 0))
      .sort(([a], [b]) => (a < b ? -1 : 1)),
  );
}

/**
 * The cloud copy and this device's data are the same, whatever the order of the fields. Export time and device settings are
 * left out, as in `fingerprint`. Everything else counts, also a field this version does not know: the texts as saved are
 * compared, not what `parseBackup` makes of them, because that cuts very long texts and drops unknown fields without a word.
 * False when this app can't open the cloud copy (not a backup, or a newer format) or can't compare it.
 */
function holdSameData(cloud: string, local: string): boolean {
  if (!parseBackup(cloud).ok) return false;
  const text = (payload: string) => {
    const whole = JSON.parse(payload) as { data: Record<string, unknown> };
    return JSON.stringify({ ...whole, exportedAt: null, data: { ...whole.data, settings: null } }, inOneOrder);
  };
  try {
    return text(cloud) === text(local);
  } catch {
    return false; // nested too deep to write out: not what this app makes, so the person decides
  }
}

const describe = (error: unknown) => (error instanceof Error ? error.message : String(error));

export interface SyncEngine {
  /** Brings this device and the cloud level, or reports why it didn't. Never throws. */
  sync(): Promise<SyncOutcome>;
  /** After a conflict: keep the cloud copy or this device's data. Never throws. */
  resolve(choice: ConflictChoice): Promise<SyncOutcome>;
  /** True when this device has changes the cloud doesn't have yet */
  isDirty(): boolean;
  /** The cloud version this device's data is exactly level with, or null when there are changes on this device (or no sync yet) */
  syncedVersion(): number | null;
  /** The account signed out: from now on nothing is uploaded and nothing local is replaced */
  cancel(): void;
}

/**
 * Robustness / pitfalls guarded against (this engine changes the cloud copy and the local data):
 * - Two devices saving at once / stale preconditions: every upload is conditional on the version this device last
 *   saw (`remote.push(payload, baseVersion)`, an atomic compare-and-set in the database). A lost race comes back as
 *   a conflict, never as a silent overwrite.
 * - Both sides changed: nothing is merged or overwritten automatically; the outcome is 'conflict' and the person
 *   picks a side. Picking "this device" is itself conditional on the cloud version just read.
 * - First sync with data on both sides: no `baseVersion` yet, so it is treated as a conflict unless this device is
 *   empty (then the cloud copy is simply taken). A fresh install never uploads an empty state over real data.
 * - Asking about two identical copies (an own upload whose answer was lost, then a reload or an ended plan): before a
 *   conflict is reported, the data itself is compared, not the fingerprints, so a hash collision can't hide a real
 *   difference. A cloud copy this app can't open never counts as the same. Nothing is written on either side.
 * - Edits during an upload: after a successful push the remembered fingerprint is that of the payload that was
 *   SENT, not of the current data, so an edit made meanwhile still counts as a change and goes up next time.
 * - Lost acknowledgement: if a push throws, it may still have committed. The sent payload is remembered (in memory)
 *   and, when the next fetch shows version base+1 with exactly that payload, it is recognised as our own save
 *   instead of a conflict. A push is never repeated blindly.
 * - A refused upload (the cloud answered "not allowed") is certain, so it is an 'error', never 'unknown': the caller can say
 *   why and stop, instead of retrying something that can't succeed. Only the remote decides what is certain; anything it
 *   throws still counts as unknown.
 * - A bad cloud copy (unreadable, newer format) is parsed and validated BEFORE anything local is replaced; the local
 *   apply reports failed/unknown and the sync state only advances on a confirmed 'ok'.
 * - Size: payloads over MAX_SNAPSHOT_CHARS characters or MAX_SNAPSHOT_BYTES bytes are refused before any request is
 *   made (the database counts bytes, so a long text in a multi-byte script can't pass here and fail there forever).
 * - Overlapping runs: a second `sync()` while one is running shares its result instead of starting a parallel one.
 * - Another account's state: meta saved for a different user id is ignored.
 * - Two windows uploading within the same moment: the one that loses the upload race reads the cloud copy again once. If
 *   that copy is the other window's upload (the version it recorded in the shared record) and this window's data already
 *   holds all of it, this window uploads on top of it, conditional on that version. If anything in the cloud copy is
 *   missing or older here, or it came from another device, the person is asked. At most one such retry per run.
 * - Two windows of the app on one device, each with its own engine: before judging "changed here", a newer record saved
 *   by the other window (a higher cloud version) is taken over when this window's data is exactly what it synced, so
 *   what it uploaded is not mistaken for this window's own change. A window whose data differs (it missed that save, or
 *   was edited) keeps its own record and takes the usual route (pull, or conflict), never an upload over a cloud copy it
 *   has not seen. A record that is older, empty, unreadable or of another account is ignored.
 * - Signing out in the middle of a run: `cancel()` is checked after every wait and right before anything is uploaded or
 *   replaced locally, so a late answer from the cloud can't be imported (or an upload made) for a signed-out account.
 * - Choosing a side in a conflict while a sync is running: `resolve()` waits for that run and then runs alone, so two
 *   fetches, pushes or local replacements never overlap and `inflight` can't be overwritten by the other one.
 */
export function createSyncEngine(userId: string, deps: SyncDeps): SyncEngine {
  const now = () => (deps.now ? deps.now() : new Date()).toISOString();

  let meta: SyncMeta = (() => {
    const saved = deps.loadMeta();
    return saved && saved.userId === userId
      ? saved
      : { userId, baseVersion: null, syncedFingerprint: null, lastSyncedAt: null };
  })();
  const remember = (next: SyncMeta) => {
    meta = next;
    try {
      deps.saveMeta(next);
    } catch { /* best effort: memory still has it, the worst case after a reload is a conflict prompt */ }
  };

  /** A push that threw: what was sent, and the version it would have created */
  let inflight: { payload: string; version: number } | null = null;
  let running: Promise<SyncOutcome> | null = null;

  /**
   * Another window of the app on this device shares this device's saved record and may have synced since this engine
   * last looked. When that record is further along (a higher cloud version) AND this window's data is exactly what it
   * synced (this window followed that window's save), take it: otherwise the data that window uploaded would count here
   * as "changed on this device" and cause a false conflict. A window whose data is NOT what the record synced (it missed
   * the save, or was edited since) keeps its own record, so it can never be treated as up to date with a cloud copy it
   * has not seen and upload over it.
   */
  const refreshMeta = (currentFingerprint: string) => {
    let saved: SyncMeta | null;
    try {
      saved = deps.loadMeta();
    } catch {
      return;
    }
    if (!saved || saved.userId !== userId || saved.baseVersion === null) return;
    if (saved.syncedFingerprint !== currentFingerprint) return;
    if (meta.baseVersion === null || saved.baseVersion > meta.baseVersion) meta = saved;
  };

  const isDirty = () => {
    const current = fingerprint(deps.exportLocal());
    refreshMeta(current);
    return current !== meta.syncedFingerprint;
  };

  let cancelled = false;
  const SIGNED_OUT: SyncOutcome = { kind: 'error', message: 'You signed out, so nothing was changed.' };

  const pull = (remote: RemoteSnapshot, replacesLocalWork = false): SyncOutcome => {
    if (cancelled) return SIGNED_OUT;
    const parsed = parseBackup(remote.payload);
    if (!parsed.ok) return { kind: 'error', message: `The cloud copy can't be used: ${parsed.error}` };
    const result = deps.applyRemote(parsed.data, { replacesLocalWork });
    if (result.status === 'failed') return { kind: 'error', message: result.reason ?? 'The cloud data could not be saved on this device.' };
    if (result.status === 'unknown') return { kind: 'unknown', message: result.reason ?? 'It is not certain the cloud data was saved on this device.' };
    // Fingerprint what is now local (the app normalises on import), not what was in the cloud
    remember({ userId, baseVersion: remote.version, syncedFingerprint: fingerprint(deps.exportLocal()), lastSyncedAt: now() });
    return { kind: 'pulled' };
  };

  const push = async (baseVersion: number | null): Promise<SyncOutcome> => {
    if (cancelled) return SIGNED_OUT;
    const payload = deps.exportLocal();
    if (exceedsSnapshotLimit(payload)) {
      return { kind: 'error', message: 'Your data is too large to sync. Nothing was uploaded.' };
    }
    inflight = { payload, version: (baseVersion ?? 0) + 1 };
    let result: PushResult;
    try {
      result = await deps.remote.push(payload, baseVersion);
    } catch (error) {
      // May or may not have committed: keep `inflight` so the next fetch can recognise it
      return { kind: 'unknown', message: `Could not confirm the upload (${describe(error)}). It will be checked on the next sync.` };
    }
    inflight = null;
    if (!result.ok) {
      return result.reason === 'refused'
        ? { kind: 'error', message: `The cloud refused the upload (${result.message}).` }
        : { kind: 'conflict', cloudUpdatedAt: '' };
    }
    remember({ userId, baseVersion: result.version, syncedFingerprint: fingerprint(payload), lastSyncedAt: now() });
    return { kind: 'pushed' };
  };

  /**
   * Both this window and the cloud changed, but the cloud's change was made by another window of the app on this device
   * (it is the version that window just recorded in the shared saved record), and this window's data already holds all of
   * it (it followed that window's saves and added its own). Then uploading this window's data over it loses nothing, so
   * there is nothing for the person to decide. Anything else (a change from another device, data this window has not
   * seen) is not this case and stays a conflict.
   */
  const followsOtherWindow = (remote: RemoteSnapshot): boolean => {
    let saved: SyncMeta | null;
    try {
      saved = deps.loadMeta();
    } catch {
      return false;
    }
    if (!saved || saved.userId !== userId || saved.baseVersion !== remote.version) return false;
    // Anything here that the cloud copy lacks must have been made after this window last synced; otherwise the other
    // window deleted it, and uploading would bring it back
    const since = meta.lastSyncedAt ? Date.parse(meta.lastSyncedAt) : Number.NaN;
    if (Number.isNaN(since)) return false;
    const cloud = parseBackup(remote.payload);
    const local = parseBackup(deps.exportLocal());
    return cloud.ok && local.ok && containsAll(local.data, cloud.data, since);
  };

  /**
   * This device and the cloud hold the same data, whatever their versions say: record the cloud's version as synced.
   * False (and nothing recorded) when they differ or the cloud copy can't be opened.
   */
  const settleIfSame = (remote: RemoteSnapshot): boolean => {
    const local = deps.exportLocal();
    if (!holdSameData(remote.payload, local)) return false;
    remember({ userId, baseVersion: remote.version, syncedFingerprint: fingerprint(local), lastSyncedAt: now() });
    return true;
  };

  const run = async (attempt = 0): Promise<SyncOutcome> => {
    // A lost race for the upload (another window uploaded a moment before) is looked at once more with the new cloud
    // copy: the upload did not happen, so trying again after reading is safe. Never more than once.
    const pushOnce = async (base: number | null): Promise<SyncOutcome> => {
      const outcome = await push(base);
      return outcome.kind === 'conflict' && attempt === 0 ? run(1) : outcome;
    };
    let remote: RemoteSnapshot | null;
    try {
      remote = await deps.remote.fetch();
    } catch (error) {
      return { kind: 'error', message: `The cloud can't be reached (${describe(error)}).` };
    }
    if (cancelled) return SIGNED_OUT;
    refreshMeta(fingerprint(deps.exportLocal())); // the other window may have synced while this one waited

    // An earlier upload whose answer was lost: did it land?
    if (inflight && remote && remote.version === inflight.version && remote.payload === inflight.payload) {
      remember({ userId, baseVersion: remote.version, syncedFingerprint: fingerprint(remote.payload), lastSyncedAt: now() });
      inflight = null;
    } else if (inflight) {
      inflight = null; // it did not land (or something newer replaced it): decide from the current state
    }

    // An answer older than a version this device already knows of (the other window uploaded while this one was reading)
    // is out of date: acting on it would pull an older copy over newer data. Read once more, then give up without
    // changing anything.
    if (remote && meta.baseVersion !== null && remote.version < meta.baseVersion) {
      return attempt === 0 ? run(1) : { kind: 'error', message: 'The cloud answered with an older copy than this device already has. Nothing was changed; it will be checked again.' };
    }

    if (!remote) return pushOnce(null);

    if (meta.baseVersion === null) {
      if (deps.localIsEmpty()) return pull(remote);
      if (settleIfSame(remote)) return { kind: 'up-to-date' };
      return { kind: 'conflict', cloudUpdatedAt: remote.updatedAt };
    }

    const dirty = isDirty();
    if (remote.version === meta.baseVersion) return dirty ? pushOnce(meta.baseVersion) : { kind: 'up-to-date' };
    if (!dirty) return pull(remote);
    if (settleIfSame(remote)) return { kind: 'up-to-date' };
    if (followsOtherWindow(remote)) return pushOnce(remote.version);
    return { kind: 'conflict', cloudUpdatedAt: remote.updatedAt };
  };

  const guarded = async (work: () => Promise<SyncOutcome>): Promise<SyncOutcome> => {
    try {
      return await work();
    } catch (error) {
      return { kind: 'error', message: describe(error) };
    }
  };

  return {
    isDirty,
    syncedVersion: () => (isDirty() ? null : meta.baseVersion),
    sync() {
      if (!running) {
        running = guarded(() => run()).finally(() => { running = null; });
      }
      return running;
    },
    cancel() {
      cancelled = true;
    },
    resolve(choice) {
      const start = (): Promise<SyncOutcome> => {
        running = guarded(async () => {
          let remote: RemoteSnapshot | null;
          try {
            remote = await deps.remote.fetch();
          } catch (error) {
            return { kind: 'error', message: `The cloud can't be reached (${describe(error)}).` };
          }
          if (cancelled) return SIGNED_OUT;
          if (choice === 'cloud') {
            // Not "there is none": the server also hides a copy it does not let this account read (its plan ended)
            return remote ? pull(remote, true) : { kind: 'error', message: 'The account copy can\'t be read right now. Nothing was changed.' };
          }
          // This device wins: overwrite, but only the version we just read
          return push(remote ? remote.version : null);
        }).finally(() => { running = null; });
        return running;
      };
      // Never alongside a sync: wait for the one that is running (its outcome does not matter here), then go
      return running ? running.then(start, start) : start();
    },
  };
}
