import type { CleanData, CommitResult } from '../utils/backup.ts';
import { mergeAppData } from '../utils/windowSync.ts';
import { changesBetween, cleanForSync, fromRows, inBatches, rowKey, sameRows, toRows, type Change, type Rows } from './rows.ts';

/**
 * Sync, the part that decides what to do. It knows nothing about Supabase, the browser or React: everything it touches comes in
 * through `SyncDeps`, so every failure path can be tested with fakes.
 *
 * The server keeps one row per item and counts the changes of a profile (`seq`). This device remembers the rows as it last saw
 * them, and the number they had (`SyncRecord`). Each sync
 *   1. reads what is new since that number,
 *   2. joins it with this device's data (`mergeAppData`). The remembered rows are what both started from, so it is known what
 *      changed and what was deleted on which side,
 *   3. saves the join on this device, then the new rows and number, and
 *   4. sends the items that differ from the server's.
 * Nobody is asked, except when nothing says what both sides started from: this device has data that was never synced with this
 * account, and the account has other data.
 */

/** Where a profile on the server stands. `generation` changes when a deleted profile is brought back: numbers from before mean nothing then. */
export interface SyncPoint {
  generation: string;
  seq: number;
}

export interface SyncRecord extends SyncPoint {
  userId: string;
  /** The same as in the token next to the app's data, or this record does not belong to that data (see `SyncDeps.token`) */
  stamp: string;
  /** The server's rows exactly as they are there, without the deleted ones */
  rows: Rows;
}

export interface SyncToken {
  userId: string;
  stamp: string;
}

export interface RemoteItem {
  key: string;
  /** Null: deleted */
  data: string | null;
  seq: number;
}

type Refusal = { status: 'no-plan' | 'deleted' };
type Saved = { status: 'saved' } & SyncPoint;

/** One profile on the server. Every call throws when it can't be told whether it worked. */
export interface RemoteProfile {
  /** Null: there is none, or the account may not read it (its plan ended). `size` is 0 only when it has no items at all. */
  read(): Promise<(SyncPoint & { size: number; deleted: boolean }) | null>;
  /** All items that changed after `seq`, in the order of their numbers, deleted ones too */
  readItems(seq: number): Promise<RemoteItem[]>;
  /** Makes the profile. One that is there already stays as it is, a deleted one is only brought back (empty) with `restore`. */
  create(restore: boolean): Promise<Saved | Refusal>;
  /** Saves all changes or none, and only if the server still stands at `seen` */
  save(seen: SyncPoint, changes: readonly Change[]): Promise<Saved | Refusal | { status: 'behind' | 'missing' | 'full' | 'item-size' }>;
}

/** The server answered, and it is certain that nothing was saved */
export class RefusedError extends Error {}

export interface SyncDeps {
  remote: RemoteProfile;
  /** Where the record is kept. May fail or lose it. */
  records: { load(): Promise<SyncRecord | null>; save(record: SyncRecord): Promise<void> };
  /**
   * A note that is kept together with the app's own data, and goes when that is removed, damaged or put back to an older state. Only
   * with the matching one is a record trusted: if the data was lost and the record was not, every missing item would look deleted.
   */
  token: {
    read(): SyncToken | null;
    /** Writes `next` if the note is still `before` and the data is still there. False: it was not written. */
    replace(before: SyncToken | null, next: SyncToken): boolean;
  };
  local: {
    /** The data as the app shows it */
    current(): CleanData;
    /** Takes in what other windows saved and saves what waits here. False: storage does not hold what the app shows. */
    settle(): boolean;
    replace(data: CleanData, options: { saveUndoCopy: boolean }): CommitResult;
  };
  /** Runs `work` while no other window of the app syncs this profile */
  alone<T>(work: () => Promise<T>): Promise<T>;
  newStamp(): string;
}

export interface Amount {
  tasks: number;
  lists: number;
}

export type SyncOutcome =
  | { kind: 'up-to-date' | 'pushed' | 'pulled' }
  /** Both have data that never met: the person chooses (`resolve`) */
  | { kind: 'conflict'; account: Amount; device: Amount }
  /** The profile was deleted on another device: the person decides (`restore`, or deleting it here too). `empty`: there is nothing in it here. */
  | { kind: 'deleted'; empty: boolean }
  | { kind: 'no-plan' }
  /** What was saved is complete, the rest was certainly not */
  | { kind: 'error'; message: string }
  /** A change may or may not have gone through; the next sync finds out */
  | { kind: 'unknown'; message: string };

export type ConflictChoice = 'combine' | 'cloud' | 'device';

export interface SyncEngine {
  /** Brings this device and the account level, or reports why it didn't. Never throws. */
  sync(): Promise<SyncOutcome>;
  /** The answer to a conflict: both joined, only the account's data, or only this device's. Never throws. */
  resolve(choice: ConflictChoice): Promise<SyncOutcome>;
  /** Brings the deleted profile back with this device's data. Never throws. */
  restore(): Promise<SyncOutcome>;
  /** True when this device has changes the account doesn't have yet, or that can't be told */
  isDirty(): boolean;
  /** Where the account stands when this device's data is exactly level with it, else null */
  syncedPoint(): SyncPoint | null;
  /** The account signed out: from now on nothing is uploaded and nothing local is replaced */
  cancel(): void;
}

/** Other devices that save at the same moment are caught up with this many times before giving up until the next sync */
const MAX_ROUNDS = 4;
const EMPTY: CleanData = { tasks: [], lists: [], listGroups: [], categories: [], customTimePresets: [], disabledBuiltInPresets: [] };
const SIGNED_OUT: SyncOutcome = { kind: 'error', message: 'You signed out, so nothing was changed.' };
const NOT_SAVED_HERE: SyncOutcome = { kind: 'error', message: 'Your latest changes could not be saved on this device, so nothing was synced.' };

const describe = (error: unknown) => (error instanceof Error ? error.message : String(error));
const unreachable = (error: unknown): SyncOutcome => ({ kind: 'error', message: error instanceof RefusedError ? error.message : `The account can't be reached (${describe(error)}).` });
const amountOf = (data: CleanData): Amount => ({ tasks: data.tasks.length, lists: data.lists.length });

/** What is wrong with items that are too large to send, in words */
function aboutTooLarge(changes: readonly Change[]): string {
  const { title, name } = JSON.parse(changes[0].data ?? '{}') as { title?: string; name?: string };
  const others = changes.length > 1 ? ` and ${changes.length - 1} more` : '';
  return `“${(title ?? name ?? 'An item').slice(0, 60)}”${others} can't be synced, because it holds more than 1 MB. Shorten its notes or steps. Everything else is synced.`;
}

/**
 * Robustness / pitfalls guarded against (this engine changes the account's data and this device's):
 * - Two devices saving at once: every save says what this device has seen, and the server refuses it when there is more. Then
 *   that is read and joined, and the rest is sent again, at most MAX_ROUNDS times.
 * - Deletions that nobody made: an item counts as deleted here only if the record of the rows belongs to exactly this data (the
 *   token). Without one (storage cleared, data damaged or put back, browser stopped before its last write) both sides are joined and
 *   nothing is deleted. For the same reason the order is always: the app's data, the record, the token. And nothing is sent or
 *   recorded that is not saved on this device first.
 * - The server has started the profile over, or was set back to an older copy: numbers of another generation, or higher ones than the
 *   server's, mean nothing. Both sides are joined as above.
 * - Data of two accounts mixed: a record of another account is ignored, and the person is asked before their data meets.
 * - A new device emptying the account: with no data here, the account's is taken. No side is ever replaced without an answer.
 * - A profile deleted on another device: this device's copy neither brings it back nor goes, until the person decides.
 * - A plan that ended: the server then shows no rows at all. That is never taken for "there is no data": the profile is made first,
 *   which the server refuses. If it ends between two requests, the newest item is missing, and nothing is changed.
 * - Lost answer: the items may be saved. The next sync reads them back, finds them equal, and sends nothing twice.
 * - Stopped halfway through a large upload: each portion is recorded when it is saved, and its order never leaves a task without its list.
 * - Edits while it runs: the data is read again after every wait, right before it is joined and before it is sent. What changes
 *   later differs from the recorded rows, so it goes up next time.
 * - Several windows: one syncs at a time, where the browser can arrange that. Where it can't, the token changes under one of
 *   them, which then starts again.
 * - A server with items of a newer app version: unknown details stay on the server as long as the item is not edited here, because
 *   rows are compared after cleaning both sides the same way.
 * - Items the server would refuse: they are left out and named, so they don't hold up the others.
 * - Signing out in the middle: checked after every wait, before anything is uploaded or replaced.
 * - Overlapping calls: a second `sync()` shares the result of the first, an answer to a question waits for it.
 */
export function createSyncEngine(userId: string, deps: SyncDeps): SyncEngine {
  let cancelled = false;
  let running: Promise<SyncOutcome> | null = null;
  /** The record as last loaded or saved here, so it is not read from the database each time */
  let latest: SyncRecord | null = null;
  /** The last rows that were cleaned, with the result */
  let cleaned: { from: Rows; data: CleanData; rows: Rows } | null = null;

  const cleanRows = (rows: Rows, now: Date) => {
    if (cleaned?.from !== rows) {
      const data = fromRows(rows, now);
      cleaned = { from: rows, data, rows: toRows(data) };
    }
    return cleaned;
  };

  const loadRecord = async (token: SyncToken | null): Promise<SyncRecord | null> => {
    if (token?.userId !== userId) return null;
    if (latest?.stamp !== token.stamp) {
      const saved = await deps.records.load().catch(() => null);
      latest = saved?.userId === userId && saved.stamp === token.stamp ? saved : null;
    }
    return latest;
  };

  const refused = ({ status }: Refusal): SyncOutcome => (status === 'deleted' ? deleted() : { kind: 'no-plan' });
  const deleted = (): SyncOutcome => ({ kind: 'deleted', empty: toRows(cleanForSync(deps.local.current(), new Date()).data).size === 0 });

  /** One round. 'again': something changed meanwhile, so start over with what is there now. */
  const round = async (choice: ConflictChoice | null, restore: boolean): Promise<SyncOutcome | 'again'> => {
    let token = deps.token.read();
    const record = await loadRecord(token);

    // ---- 1. What is new on the server
    let known: SyncRecord | null;
    let items: RemoteItem[] = [];
    let point: SyncPoint;
    try {
      let profile = await deps.remote.read();
      if (cancelled) return SIGNED_OUT;
      if (!profile || (profile.deleted && restore)) {
        const made = await deps.remote.create(restore);
        if (cancelled) return SIGNED_OUT;
        if (made.status !== 'saved') return refused(made);
        if (made.seq > 0) return 'again'; // it was there, or is there again: read it
        profile = { ...made, size: 0, deleted: false };
      }
      if (profile.deleted) return deleted();
      known = record && record.generation === profile.generation && record.seq <= profile.seq ? record : null;
      const since = known?.seq ?? 0;
      if (profile.seq > since) {
        items = await deps.remote.readItems(since);
        if (cancelled) return SIGNED_OUT;
      }
      const newest = items.at(-1)?.seq ?? since;
      if (profile.size > 0 && newest < profile.seq) return { kind: 'error', message: 'The account\'s data could not be read completely. Nothing was changed.' };
      point = { generation: profile.generation, seq: Math.max(profile.seq, newest) };
    } catch (error) {
      return unreachable(error);
    }
    let rows: Rows = known?.rows ?? new Map();
    if (items.length > 0) {
      const next = new Map(rows);
      for (const { key, data } of items) {
        if (data === null) next.delete(key);
        else next.set(key, data);
      }
      rows = next;
    }

    // ---- 2. and 3. Joined with this device's data, and saved here. No waiting from here to `records.save`.
    if (!deps.local.settle()) return NOT_SAVED_HERE;
    const now = new Date();
    const base = known && cleanRows(known.rows, now).data;
    const incoming = cleanRows(rows, now);
    const local = cleanForSync(deps.local.current(), now);
    const localRows = toRows(local.data);
    let joined: CleanData;
    if (base) joined = incoming.data === base ? local.data : mergeAppData(base, local.data, incoming.data);
    else if (incoming.rows.size === 0 || sameRows(incoming.rows, localRows)) joined = local.data;
    else if (choice === 'device') joined = local.data;
    else if (choice === 'cloud') joined = mergeAppData(EMPTY, EMPTY, incoming.data);
    else if (choice === 'combine' || localRows.size === 0 || token?.userId === userId) joined = mergeAppData(EMPTY, local.data, incoming.data);
    else return { kind: 'conflict', account: amountOf(incoming.data), device: amountOf(local.data) };
    joined = cleanForSync(joined, now).data;

    let pulled = false;
    if (local.renamed || !sameRows(toRows(joined), localRows)) {
      const result = deps.local.replace(joined, { saveUndoCopy: !base && choice !== null && localRows.size > 0 });
      if (result.status === 'failed') return { kind: 'error', message: result.reason ?? 'The account\'s data could not be saved on this device.' };
      if (result.status === 'unknown') return { kind: 'unknown', message: result.reason ?? 'It is not certain that the account\'s data was saved on this device.' };
      pulled = true;
    }

    /** Remembers what the server has. Only called when this device's storage already holds all of it. */
    const remember = async (next: SyncPoint, nextRows: Rows): Promise<boolean> => {
      const nextRecord: SyncRecord = { generation: next.generation, seq: next.seq, rows: nextRows, userId, stamp: deps.newStamp() };
      await deps.records.save(nextRecord).catch(() => { /* kept in memory: a reload then compares everything */ });
      const nextToken = { userId, stamp: nextRecord.stamp };
      if (!deps.token.replace(token, nextToken)) return false;
      token = nextToken;
      latest = nextRecord;
      return true;
    };
    if (!known || known.seq !== point.seq) {
      if (!(await remember(point, rows))) return 'again';
      if (cancelled) return SIGNED_OUT;
    }

    // ---- 4. What the server does not have yet. Edits made during the wait above are in it, once they are saved here too.
    if (!deps.local.settle()) return NOT_SAVED_HERE;
    const changes = changesBetween(incoming.rows, toRows(cleanForSync(deps.local.current(), now).data));
    const { batches, tooLarge } = inBatches(changes);
    for (const batch of batches) {
      let answer: Awaited<ReturnType<RemoteProfile['save']>>;
      try {
        answer = await deps.remote.save(point, batch);
      } catch (error) {
        if (error instanceof RefusedError) return { kind: 'error', message: error.message };
        return { kind: 'unknown', message: `Could not confirm the upload (${describe(error)}). It will be checked on the next sync.` };
      }
      switch (answer.status) {
        case 'behind':
        case 'missing':
          return 'again';
        case 'deleted':
        case 'no-plan':
          return refused({ status: answer.status });
        case 'full':
          return { kind: 'error', message: 'This profile holds more than an account can keep (20 MB). Delete tasks you no longer need, or shorten long notes.' };
        case 'item-size':
          return { kind: 'error', message: 'The account refused an item, because it is too large.' };
      }
      const next = new Map(rows);
      for (const { kind, id, data } of batch) {
        if (data === null) next.delete(rowKey(kind, id));
        else next.set(rowKey(kind, id), data);
      }
      rows = next;
      point = { generation: answer.generation, seq: answer.seq };
      // Not remembered: the next round or sync reads these items back, which changes nothing
      if (!(await remember(point, rows))) return 'again';
      if (cancelled) return SIGNED_OUT;
    }
    if (tooLarge.length > 0) return { kind: 'error', message: aboutTooLarge(tooLarge) };
    return { kind: batches.length > 0 ? 'pushed' : pulled ? 'pulled' : 'up-to-date' };
  };

  const start = (choice: ConflictChoice | null, restore: boolean): Promise<SyncOutcome> => {
    const work = async (): Promise<SyncOutcome> => {
      for (let n = 0; n < MAX_ROUNDS; n++) {
        if (cancelled) return SIGNED_OUT;
        const outcome = await round(choice, restore);
        if (outcome !== 'again') return outcome;
      }
      return { kind: 'error', message: 'Other devices are saving at the same moment. This device will try again.' };
    };
    const current = deps.alone(work)
      .catch((error: unknown): SyncOutcome => ({ kind: 'error', message: describe(error) }))
      .finally(() => { if (running === current) running = null; });
    running = current;
    return current;
  };
  /** Never alongside a sync: waits for the one that is running (its outcome does not matter here), then goes */
  const startAfter = (choice: ConflictChoice | null, restore: boolean) => (running ? running.then(() => start(choice, restore)) : start(choice, restore));

  const isDirty = () => {
    if (!latest || deps.token.read()?.stamp !== latest.stamp) return true;
    const now = new Date();
    return !sameRows(cleanRows(latest.rows, now).rows, toRows(cleanForSync(deps.local.current(), now).data));
  };

  return {
    sync: () => running ?? start(null, false),
    resolve: (choice) => startAfter(choice, false),
    restore: () => startAfter(null, true),
    isDirty,
    syncedPoint: () => (latest && !isDirty() ? { generation: latest.generation, seq: latest.seq } : null),
    cancel: () => { cancelled = true; },
  };
}
