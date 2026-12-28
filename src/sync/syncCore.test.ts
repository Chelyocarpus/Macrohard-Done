import { describe, expect, it } from 'vitest';
import { createBackup, parseBackup, type BackupData, type CommitResult } from '../utils/backup.ts';
import { createSyncEngine, fingerprint, MAX_SNAPSHOT_BYTES, MAX_SNAPSHOT_CHARS, type PushResult, type RemoteSnapshot, type RemoteStore, type SyncMeta } from './syncCore.ts';
import type { Task } from '../types/index.ts';

const USER = 'user-1';

function task(id: string, title: string): Task {
  const date = new Date('2026-01-01T00:00:00Z');
  return {
    id, title, completed: false, important: false, myDay: false, pinned: false, pinnedGlobally: false,
    // 't2' stands for a task made after the windows last synced (see twoWindows' clock); the others are older
    order: 0, createdAt: id === 't2' ? new Date('2026-04-01T00:00:00Z') : date, updatedAt: date, listId: 'all', categoryIds: [], steps: [],
  };
}

function backupOf(titles: string[], exportedAt = new Date('2026-02-01T00:00:00Z')): string {
  return createBackup({
    tasks: titles.map((title, i) => task(`t${i}`, title)),
    lists: [], listGroups: [], categories: [], customTimePresets: [], disabledBuiltInPresets: [],
    themePreference: 'system', rowDensity: 'compact', sidebarCollapsed: false,
  }, exportedAt);
}

/** An in-memory cloud with the same compare-and-set rule as the database */
class FakeCloud implements RemoteStore {
  row: RemoteSnapshot | null = null;
  fetchError: Error | null = null;
  /** 'before': the request is lost, nothing saved. 'after': saved, but the answer is lost. */
  failNextPush: 'before' | 'after' | null = null;
  /** While set, the cloud answers every upload with "not allowed" and this reason */
  refusal: string | null = null;
  pushes = 0;
  fetches = 0;
  /** While set, a fetch waits for it (to test what happens while a request is in the air) */
  fetchGate: Promise<void> | null = null;
  beforePush: (() => void) | null = null;

  async fetch() {
    this.fetches += 1;
    if (this.fetchGate) await this.fetchGate;
    if (this.fetchError) throw this.fetchError;
    return this.row ? { ...this.row } : null;
  }

  async push(payload: string, base: number | null): Promise<PushResult> {
    this.pushes += 1;
    this.beforePush?.();
    if (this.failNextPush === 'before') { this.failNextPush = null; throw new Error('network down'); }
    if (this.refusal) return { ok: false, reason: 'refused', message: this.refusal };
    const current = this.row?.version ?? null;
    if (current !== base) return { ok: false, reason: 'conflict' };
    this.row = { payload, version: (base ?? 0) + 1, updatedAt: '2026-02-02T00:00:00Z' };
    if (this.failNextPush === 'after') { this.failNextPush = null; throw new Error('timeout'); }
    return { ok: true, version: this.row.version };
  }

  /** Another device saved something */
  otherDeviceSaves(titles: string[]) {
    this.row = { payload: backupOf(titles), version: (this.row?.version ?? 0) + 1, updatedAt: '2026-02-03T00:00:00Z' };
  }
}

function setup(localTitles: string[], opts: { meta?: SyncMeta | null; applyResult?: CommitResult } = {}) {
  const cloud = new FakeCloud();
  const device = { titles: localTitles, meta: opts.meta ?? null as SyncMeta | null, applied: [] as BackupData[], applyOptions: [] as { replacesLocalWork: boolean }[], applyResult: opts.applyResult ?? { status: 'ok' } as CommitResult };
  const engine = createSyncEngine(USER, {
    remote: cloud,
    loadMeta: () => device.meta,
    saveMeta: (meta) => { device.meta = meta; },
    exportLocal: () => backupOf(device.titles),
    applyRemote: (data, options) => {
      device.applied.push(data);
      device.applyOptions.push(options);
      if (device.applyResult.status !== 'failed') device.titles = data.tasks.map((t) => t.title);
      return device.applyResult;
    },
    localIsEmpty: () => device.titles.length === 0,
  });
  return { cloud, device, engine };
}

describe('fingerprint', () => {
  it('ignores the export time and the device settings, but not the data', () => {
    expect(fingerprint(backupOf(['a'], new Date(1)))).toBe(fingerprint(backupOf(['a'], new Date(2))));
    expect(fingerprint(backupOf(['a']))).not.toBe(fingerprint(backupOf(['b'])));
  });
});

describe('first sync', () => {
  it('uploads when the cloud has nothing', async () => {
    const { cloud, device, engine } = setup(['a']);
    expect(await engine.sync()).toEqual({ kind: 'pushed' });
    expect(cloud.row?.version).toBe(1);
    expect(device.meta?.baseVersion).toBe(1);
    expect(engine.isDirty()).toBe(false);
  });

  it('takes the cloud copy when this device is empty', async () => {
    const { cloud, device, engine } = setup([]);
    cloud.otherDeviceSaves(['from cloud']);
    expect(await engine.sync()).toEqual({ kind: 'pulled' });
    expect(device.titles).toEqual(['from cloud']);
    expect(device.meta?.baseVersion).toBe(1);
  });

  it('reports a conflict, and changes nothing, when both sides already have data', async () => {
    const { cloud, device, engine } = setup(['mine']);
    cloud.otherDeviceSaves(['theirs']);
    const before = cloud.row;
    expect((await engine.sync()).kind).toBe('conflict');
    expect(device.titles).toEqual(['mine']);
    expect(cloud.row).toEqual(before);
    expect(cloud.pushes).toBe(0);
  });
});

describe('later syncs', () => {
  const synced = (): SyncMeta => ({ userId: USER, baseVersion: 1, syncedFingerprint: fingerprint(backupOf(['a'])), lastSyncedAt: null });

  it('does nothing when neither side changed', async () => {
    const { cloud, engine } = setup(['a'], { meta: synced() });
    cloud.row = { payload: backupOf(['a']), version: 1, updatedAt: 'x' };
    expect(await engine.sync()).toEqual({ kind: 'up-to-date' });
    expect(cloud.pushes).toBe(0);
  });

  it('uploads a local change', async () => {
    const { cloud, device, engine } = setup(['a', 'b'], { meta: synced() });
    cloud.row = { payload: backupOf(['a']), version: 1, updatedAt: 'x' };
    expect(await engine.sync()).toEqual({ kind: 'pushed' });
    expect(cloud.row?.version).toBe(2);
    expect(device.meta?.baseVersion).toBe(2);
  });

  it('downloads a change made on another device', async () => {
    const { cloud, device, engine } = setup(['a'], { meta: synced() });
    cloud.row = { payload: backupOf(['a']), version: 1, updatedAt: 'x' };
    cloud.otherDeviceSaves(['a', 'c']);
    expect(await engine.sync()).toEqual({ kind: 'pulled' });
    expect(device.titles).toEqual(['a', 'c']);
  });

  it('reports a conflict when both changed, and overwrites neither', async () => {
    const { cloud, device, engine } = setup(['a', 'mine'], { meta: synced() });
    cloud.row = { payload: backupOf(['a']), version: 1, updatedAt: 'x' };
    cloud.otherDeviceSaves(['a', 'theirs']);
    expect((await engine.sync()).kind).toBe('conflict');
    expect(device.titles).toEqual(['a', 'mine']);
    expect(cloud.row?.version).toBe(2);
    expect(cloud.pushes).toBe(0);
  });

  it('reports a conflict when another device wins the race during the upload', async () => {
    const { cloud, device, engine } = setup(['a', 'mine'], { meta: synced() });
    cloud.row = { payload: backupOf(['a']), version: 1, updatedAt: 'x' };
    cloud.beforePush = () => { cloud.otherDeviceSaves(['a', 'theirs']); };
    expect((await engine.sync()).kind).toBe('conflict');
    expect(JSON.parse(cloud.row.payload).data.tasks.map((t: Task) => t.title)).toEqual(['a', 'theirs']);
    expect(device.meta?.baseVersion).toBe(1); // unchanged: still unsynced
  });

  it('ignores sync state saved for another account', async () => {
    const other: SyncMeta = { ...synced(), userId: 'someone-else' };
    const { cloud, engine } = setup(['mine'], { meta: other });
    cloud.otherDeviceSaves(['theirs']);
    expect((await engine.sync()).kind).toBe('conflict');
  });

  it('keeps an edit made during the upload as a pending change', async () => {
    const { cloud, device, engine } = setup(['a', 'b'], { meta: synced() });
    cloud.row = { payload: backupOf(['a']), version: 1, updatedAt: 'x' };
    cloud.beforePush = () => { device.titles = ['a', 'b', 'typed meanwhile']; };
    expect(await engine.sync()).toEqual({ kind: 'pushed' });
    expect(engine.isDirty()).toBe(true);
    cloud.beforePush = null;
    expect(await engine.sync()).toEqual({ kind: 'pushed' });
    expect(cloud.row?.version).toBe(3);
  });
});

describe('failures', () => {
  const synced = (): SyncMeta => ({ userId: USER, baseVersion: 1, syncedFingerprint: fingerprint(backupOf(['a'])), lastSyncedAt: null });

  it('reports an error and changes nothing when the cloud cannot be reached', async () => {
    const { cloud, device, engine } = setup(['a', 'b'], { meta: synced() });
    cloud.fetchError = new Error('offline');
    expect((await engine.sync()).kind).toBe('error');
    expect(device.meta?.baseVersion).toBe(1);
    expect(engine.isDirty()).toBe(true);
  });

  it('upload lost before it arrived: unknown, then uploaded on the next sync', async () => {
    const { cloud, engine } = setup(['a', 'b'], { meta: synced() });
    cloud.row = { payload: backupOf(['a']), version: 1, updatedAt: 'x' };
    cloud.failNextPush = 'before';
    expect((await engine.sync()).kind).toBe('unknown');
    expect(cloud.row.version).toBe(1);
    expect(await engine.sync()).toEqual({ kind: 'pushed' });
    expect(cloud.row.version).toBe(2);
  });

  it('upload refused by the cloud: a certain error that says why, and the change goes up once it is allowed again', async () => {
    const { cloud, device, engine } = setup(['a', 'b'], { meta: synced() });
    cloud.row = { payload: backupOf(['a']), version: 1, updatedAt: 'x' };
    cloud.refusal = 'new row violates row-level security policy';
    expect(await engine.sync()).toEqual({ kind: 'error', message: 'The cloud refused the upload (new row violates row-level security policy).' });
    expect(cloud.pushes).toBe(1);
    expect(cloud.row.version).toBe(1);
    expect(device.meta?.baseVersion).toBe(1);
    expect(engine.isDirty()).toBe(true);
    cloud.refusal = null;
    expect(await engine.sync()).toEqual({ kind: 'pushed' });
    expect(cloud.row.version).toBe(2);
  });

  it('upload saved but the answer was lost: recognised as our own save, not a conflict, not repeated', async () => {
    const { cloud, device, engine } = setup(['a', 'b'], { meta: synced() });
    cloud.row = { payload: backupOf(['a']), version: 1, updatedAt: 'x' };
    cloud.failNextPush = 'after';
    expect((await engine.sync()).kind).toBe('unknown');
    expect(cloud.row.version).toBe(2);
    const pushesBefore = cloud.pushes;
    expect(await engine.sync()).toEqual({ kind: 'up-to-date' });
    expect(cloud.pushes).toBe(pushesBefore);
    expect(device.meta?.baseVersion).toBe(2);
  });

  it('refuses to upload data over the size limit, before any request', async () => {
    const { cloud } = setup([]);
    const huge = 'x'.repeat(MAX_SNAPSHOT_CHARS + 1);
    const big = createSyncEngine(USER, {
      remote: cloud, loadMeta: () => null, saveMeta: () => {},
      exportLocal: () => huge, applyRemote: () => ({ status: 'ok' }), localIsEmpty: () => false,
    });
    expect((await big.sync()).kind).toBe('error');
    expect(cloud.pushes).toBe(0);
  });

  it('refuses data that is under the character limit but over the byte limit (multi-byte text)', async () => {
    const { cloud } = setup([]);
    const wide = '€'.repeat(Math.floor(MAX_SNAPSHOT_BYTES / 3) + 1); // 3 bytes each, far fewer characters than the limit
    expect(wide.length).toBeLessThan(MAX_SNAPSHOT_CHARS);
    const big = createSyncEngine(USER, {
      remote: cloud, loadMeta: () => null, saveMeta: () => {},
      exportLocal: () => wide, applyRemote: () => ({ status: 'ok' }), localIsEmpty: () => false,
    });
    expect((await big.sync()).kind).toBe('error');
    expect(cloud.pushes).toBe(0);
  });

  it('does not apply an unreadable cloud copy', async () => {
    const { cloud, device, engine } = setup([]);
    cloud.row = { payload: '{not json', version: 3, updatedAt: 'x' };
    expect((await engine.sync()).kind).toBe('error');
    expect(device.applied).toHaveLength(0);
    expect(device.meta).toBeNull();
  });

  it('does not move on when the local save of the cloud data failed', async () => {
    const { cloud, device, engine } = setup([], { applyResult: { status: 'failed', reason: 'disk full' } });
    cloud.otherDeviceSaves(['x']);
    const outcome = await engine.sync();
    expect(outcome).toEqual({ kind: 'error', message: 'disk full' });
    expect(device.meta).toBeNull();
  });

  it('reports unknown (not pulled) when the local save could not be confirmed', async () => {
    const { cloud, device, engine } = setup([], { applyResult: { status: 'unknown', reason: 'not sure' } });
    cloud.otherDeviceSaves(['x']);
    expect((await engine.sync()).kind).toBe('unknown');
    expect(device.meta).toBeNull();
  });

  it('shares one run between overlapping calls', async () => {
    const { cloud, engine } = setup(['a']);
    const [one, two] = await Promise.all([engine.sync(), engine.sync()]);
    expect(one).toBe(two);
    expect(cloud.pushes).toBe(1);
  });
});

describe('the same data on both sides is not a conflict', () => {
  /** The app was closed and opened again: a new engine with what this device had saved */
  const reopened = (cloud: FakeCloud, device: { titles: string[]; meta: SyncMeta | null }) => {
    const next = setup(device.titles, { meta: device.meta });
    next.cloud.row = cloud.row;
    return next;
  };

  it('a first upload whose answer was lost, then a reload', async () => {
    const { cloud, device, engine } = setup(['a']);
    cloud.failNextPush = 'after';
    expect((await engine.sync()).kind).toBe('unknown');
    const again = reopened(cloud, device);
    expect(await again.engine.sync()).toEqual({ kind: 'up-to-date' });
    expect(again.device.meta).toMatchObject({ userId: USER, baseVersion: 1, syncedFingerprint: fingerprint(backupOf(['a'])) });
    expect(again.device.applied).toEqual([]);
    expect(again.cloud.pushes).toBe(0);
    expect(again.engine.isDirty()).toBe(false);
  });

  it('a later upload whose answer was lost, then a reload; the next change goes up normally', async () => {
    const { cloud, device, engine } = setup(['a']);
    await engine.sync();
    device.titles = ['a', 'b'];
    cloud.failNextPush = 'after';
    expect((await engine.sync()).kind).toBe('unknown');
    const again = reopened(cloud, device);
    expect(await again.engine.sync()).toEqual({ kind: 'up-to-date' });
    again.device.titles = ['a', 'b', 'c'];
    expect(await again.engine.sync()).toEqual({ kind: 'pushed' });
    expect(again.cloud.row?.version).toBe(3);
  });

  it('an upload whose answer was lost, then the plan ends (the copy is hidden) and is renewed', async () => {
    const { cloud, device, engine } = setup(['a']);
    await engine.sync();
    device.titles = ['a', 'b'];
    cloud.failNextPush = 'after';
    expect((await engine.sync()).kind).toBe('unknown');
    const saved = cloud.row;
    cloud.row = null;
    cloud.refusal = 'row-level security';
    expect((await engine.sync()).kind).toBe('error');
    cloud.row = saved;
    cloud.refusal = null;
    expect(await engine.sync()).toEqual({ kind: 'up-to-date' });
    expect(device.meta?.baseVersion).toBe(2);
  });

  it('data that differs still asks, also when only one field of one task does', async () => {
    const { cloud, device, engine } = setup(['a']);
    const other = JSON.parse(backupOf(['a']));
    other.data.tasks[0].important = true;
    cloud.row = { payload: JSON.stringify(other), version: 1, updatedAt: 'x' };
    expect((await engine.sync()).kind).toBe('conflict');
    expect(device.meta).toBeNull();
  });

  it('the same data written differently (fields in another order, an empty one left out) does not ask', async () => {
    const { cloud, device, engine } = setup(['a']);
    const other = JSON.parse(backupOf(['a']));
    other.data.tasks = other.data.tasks.map((t: object) => Object.fromEntries(Object.entries(t).reverse()));
    delete other.data.customTimePresets;
    cloud.row = { payload: JSON.stringify(other), version: 4, updatedAt: 'x' };
    expect(await engine.sync()).toEqual({ kind: 'up-to-date' });
    expect(device.meta?.baseVersion).toBe(4);
    expect(engine.isDirty()).toBe(false);
  });

  it('a difference this app would drop without a word still asks: the end of a very long note, or a field it does not know', async () => {
    const long = 'x'.repeat(100_000); // an import cuts texts here
    const { cloud, device, engine } = setup([`${long} mine`]);
    cloud.otherDeviceSaves([`${long} theirs`]);
    expect((await engine.sync()).kind).toBe('conflict');
    expect(device.meta).toBeNull();

    const known = setup(['a']);
    const newer = JSON.parse(backupOf(['a']));
    newer.data.tasks[0].addedLater = 'keep me';
    known.cloud.row = { payload: JSON.stringify(newer), version: 1, updatedAt: 'x' };
    expect((await known.engine.sync()).kind).toBe('conflict');
    known.cloud.row = { payload: JSON.stringify({ ...JSON.parse(backupOf(['a'])), besideTheData: 'keep me' }), version: 1, updatedAt: 'x' };
    expect((await known.engine.sync()).kind).toBe('conflict');
  });

  it('a cloud copy nested too deep to compare asks, instead of failing on every sync', async () => {
    const { cloud, engine } = setup(['a']);
    const depth = 200_000;
    const nested = `${'['.repeat(depth)}${']'.repeat(depth)}`;
    cloud.row = { payload: backupOf(['a']).replace('"data": {', () => `"data": { "deep": ${nested},`), version: 1, updatedAt: 'x' };
    expect((await engine.sync()).kind).toBe('conflict');
  });

  it('a setting switched off is not the same as one never set', async () => {
    const { cloud, engine } = setup(['a']);
    const other = JSON.parse(backupOf(['a']));
    other.data.tasks[0].addedLater = false;
    cloud.row = { payload: JSON.stringify(other), version: 1, updatedAt: 'x' };
    expect((await engine.sync()).kind).toBe('conflict');
  });

  it('a cloud copy with an item this app would skip still asks, so the item is not lost unseen', async () => {
    const { cloud, engine } = setup(['a']);
    const other = JSON.parse(backupOf(['a']));
    other.data.tasks.push({ id: 'damaged' });
    cloud.row = { payload: JSON.stringify(other), version: 1, updatedAt: 'x' };
    expect((await engine.sync()).kind).toBe('conflict');
  });

  it('a cloud copy in a format this app does not know still asks, even with the same data in it', async () => {
    const { cloud, device, engine } = setup(['a']);
    cloud.row = { payload: JSON.stringify({ ...JSON.parse(backupOf(['a'])), formatVersion: 999 }), version: 1, updatedAt: 'x' };
    expect((await engine.sync()).kind).toBe('conflict');
    expect(device.meta).toBeNull();
  });
});

describe('resolving a conflict', () => {
  it('choosing the account copy when the server hides it (the plan ended meanwhile): nothing changes, and it is not called missing', async () => {
    const { cloud, device, engine } = setup(['mine']);
    cloud.otherDeviceSaves(['theirs']);
    expect((await engine.sync()).kind).toBe('conflict');
    cloud.row = null;
    expect(await engine.resolve('cloud')).toEqual({ kind: 'error', message: 'The account copy can\'t be read right now. Nothing was changed.' });
    expect(device.titles).toEqual(['mine']);
    expect(device.applied).toEqual([]);
    expect(cloud.pushes).toBe(0);
  });

  function conflicted() {
    const ctx = setup(['mine']);
    ctx.cloud.otherDeviceSaves(['theirs']);
    return ctx;
  }

  it('keeping the cloud copy replaces this device', async () => {
    const { device, engine } = conflicted();
    await engine.sync();
    expect(await engine.resolve('cloud')).toEqual({ kind: 'pulled' });
    expect(device.titles).toEqual(['theirs']);
    expect(engine.isDirty()).toBe(false);
  });

  it('keeping this device replaces the cloud, conditional on the version just read', async () => {
    const { cloud, engine } = conflicted();
    await engine.sync();
    expect(await engine.resolve('device')).toEqual({ kind: 'pushed' });
    expect(parseBackup(cloud.row!.payload)).toMatchObject({ ok: true });
    expect(cloud.row!.version).toBe(2);
  });

  it('keeping this device is a conflict again if the cloud changed in between', async () => {
    const { cloud, engine } = conflicted();
    await engine.sync();
    cloud.beforePush = () => { cloud.otherDeviceSaves(['newer']); };
    expect((await engine.resolve('device')).kind).toBe('conflict');
    expect(JSON.parse(cloud.row!.payload).data.tasks[0].title).toBe('newer');
  });
});

describe('the undo copy of the local data', () => {
  const synced = (): SyncMeta => ({ userId: USER, baseVersion: 1, syncedFingerprint: fingerprint(backupOf(['a'])), lastSyncedAt: null });

  it('is not asked for when an empty device takes the cloud copy (nothing to lose)', async () => {
    const { cloud, device, engine } = setup([]);
    cloud.otherDeviceSaves(['from cloud']);
    await engine.sync();
    expect(device.applyOptions).toEqual([{ replacesLocalWork: false }]);
  });

  it('is not asked for in a routine download, so it never replaces the copy of the last real import', async () => {
    const { cloud, device, engine } = setup(['a'], { meta: synced() });
    cloud.row = { payload: backupOf(['a']), version: 1, updatedAt: 'x' };
    cloud.otherDeviceSaves(['a', 'c']);
    await engine.sync();
    expect(device.applyOptions).toEqual([{ replacesLocalWork: false }]);
  });

  it('is asked for when the person keeps the cloud copy over changes made on this device', async () => {
    const { cloud, device, engine } = setup(['mine']);
    cloud.otherDeviceSaves(['theirs']);
    await engine.sync();
    await engine.resolve('cloud');
    expect(device.applyOptions).toEqual([{ replacesLocalWork: true }]);
  });
});

describe('signing out in the middle of a run', () => {
  function gated() {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    return { gate, release };
  }

  it('does not import the cloud copy that arrives after the sign-out', async () => {
    const { cloud, device, engine } = setup([]);
    cloud.otherDeviceSaves(['from cloud']);
    const { gate, release } = gated();
    cloud.fetchGate = gate;
    const run = engine.sync();
    engine.cancel();
    release();
    expect((await run).kind).toBe('error');
    expect(device.applied).toHaveLength(0);
    expect(device.titles).toEqual([]);
  });

  it('does not upload after the sign-out', async () => {
    const { cloud, engine } = setup(['mine']);
    const { gate, release } = gated();
    cloud.fetchGate = gate;
    const run = engine.sync();
    engine.cancel();
    release();
    expect((await run).kind).toBe('error');
    expect(cloud.pushes).toBe(0);
    expect(cloud.row).toBeNull();
  });

  it('does not apply a conflict choice made just before the sign-out', async () => {
    const { cloud, device, engine } = setup(['mine']);
    cloud.otherDeviceSaves(['theirs']);
    await engine.sync(); // conflict
    const { gate, release } = gated();
    cloud.fetchGate = gate;
    const choice = engine.resolve('cloud');
    engine.cancel();
    release();
    expect((await choice).kind).toBe('error');
    expect(device.applied).toHaveLength(0);
    expect(device.titles).toEqual(['mine']);
  });
});

describe('choosing a side while a sync is running', () => {
  it('waits for the running sync instead of fetching and writing alongside it', async () => {
    const { cloud, engine } = setup(['mine']);
    cloud.otherDeviceSaves(['theirs']);
    let release!: () => void;
    cloud.fetchGate = new Promise<void>((resolve) => { release = resolve; });
    const running = engine.sync();
    const choice = engine.resolve('device');
    await Promise.resolve();
    await Promise.resolve();
    expect(cloud.fetches).toBe(1); // only the sync has asked the cloud so far
    release();
    expect((await running).kind).toBe('conflict');
    expect(await choice).toEqual({ kind: 'pushed' });
    expect(cloud.fetches).toBe(2);
    expect(cloud.pushes).toBe(1);
  });
});

describe('two windows of the app on one device', () => {
  // Each window has its own engine and its own copy of the data in memory; the saved sync record is shared (localStorage)
  function twoWindows(titles: string[]) {
    const cloud = new FakeCloud();
    const shared = { meta: null as SyncMeta | null };
    const makeWindow = () => {
      const win = { titles: [...titles] };
      const engine = createSyncEngine(USER, {
        remote: cloud,
        loadMeta: () => shared.meta,
        saveMeta: (meta) => { shared.meta = meta; },
        exportLocal: () => backupOf(win.titles),
        applyRemote: (data) => { win.titles = data.tasks.map((t) => t.title); return { status: 'ok' } as CommitResult; },
        localIsEmpty: () => win.titles.length === 0,
        now: () => new Date('2026-03-01T00:00:00Z'), // the windows last synced on this day
      });
      return { win, engine };
    };
    return { cloud, shared, makeWindow };
  }

  it('does not call data that the other window uploaded a change of this window (no false conflict)', async () => {
    const { cloud, makeWindow } = twoWindows(['a']);
    const first = makeWindow();
    await first.engine.sync(); // version 1
    const second = makeWindow(); // opened later: starts from the saved record
    expect(await second.engine.sync()).toEqual({ kind: 'up-to-date' });

    first.win.titles = ['a', 'b']; // edited in the first window, uploaded
    expect(await first.engine.sync()).toEqual({ kind: 'pushed' });
    second.win.titles = ['a', 'b']; // the second window follows the first one's save

    expect(second.engine.isDirty()).toBe(false);
    expect(await second.engine.sync()).toEqual({ kind: 'up-to-date' });
    expect(cloud.pushes).toBe(2);
  });

  it('never uploads over a cloud copy a window has not seen (it missed the other window\'s save)', async () => {
    const { cloud, makeWindow } = twoWindows(['a']);
    const first = makeWindow();
    await first.engine.sync();
    const stale = makeWindow(); // e.g. a frozen background tab: it never learned of what follows
    await stale.engine.sync();

    first.win.titles = ['a', 'b'];
    await first.engine.sync(); // the saved record now says version 2

    expect(stale.engine.isDirty()).toBe(false); // it still holds exactly what it synced
    expect(await stale.engine.sync()).toEqual({ kind: 'pulled' });
    expect(stale.win.titles).toEqual(['a', 'b']);
    expect(cloud.pushes).toBe(2); // the stale window uploaded nothing
  });

  it('uploads on top of the other window\'s upload when this window already holds all of it, instead of asking', async () => {
    const { cloud, makeWindow } = twoWindows(['a']);
    const first = makeWindow();
    await first.engine.sync();
    const second = makeWindow();
    await second.engine.sync();

    first.win.titles = ['a', 'b'];
    await first.engine.sync(); // version 2
    second.win.titles = ['a', 'b', 'c']; // followed the first window's save, then added its own

    expect(await second.engine.sync()).toEqual({ kind: 'pushed' });
    expect(cloud.row?.version).toBe(3);
    expect(parseBackup(cloud.row!.payload).ok && (parseBackup(cloud.row!.payload) as { data: BackupData }).data.tasks.map((t) => t.title)).toEqual(['a', 'b', 'c']);
  });

  it('reads the cloud again once when it loses the upload race, and then uploads on top of the winner', async () => {
    const { cloud, shared, makeWindow } = twoWindows(['a']);
    const first = makeWindow();
    await first.engine.sync();
    const second = makeWindow();
    await second.engine.sync();
    second.win.titles = ['a', 'b', 'c'];
    cloud.beforePush = () => {
      cloud.beforePush = null;
      // the first window uploads its change in the same moment
      const payload = backupOf(['a', 'b']);
      cloud.row = { payload, version: 2, updatedAt: '2026-02-04T00:00:00Z' };
      shared.meta = { userId: USER, baseVersion: 2, syncedFingerprint: fingerprint(payload), lastSyncedAt: '2026-02-04T00:00:00Z' };
    };

    expect(await second.engine.sync()).toEqual({ kind: 'pushed' });
    expect(cloud.row?.version).toBe(3);
    expect(cloud.pushes).toBe(3); // the first window's first upload, the lost one and the retry
  });

  it('still asks when this window has not seen what the other window uploaded', async () => {
    const { cloud, makeWindow } = twoWindows(['a']);
    const first = makeWindow();
    await first.engine.sync();
    const second = makeWindow();
    await second.engine.sync();

    first.win.titles = ['a', 'b'];
    await first.engine.sync();
    second.win.titles = ['z']; // an edit here that lacks the second task the first window added
    const before = cloud.row;

    expect((await second.engine.sync()).kind).toBe('conflict');
    expect(cloud.row).toEqual(before);
  });

  it('still asks when the other window deleted something this window still has (an upload would bring it back)', async () => {
    const { cloud, makeWindow } = twoWindows(['a', 'b']);
    const first = makeWindow();
    await first.engine.sync();
    const second = makeWindow();
    await second.engine.sync();

    first.win.titles = ['a']; // the first window deletes the second task and uploads
    await first.engine.sync();
    second.win.titles = ['a changed', 'b']; // an edit here; it still has the deleted task
    const before = cloud.row;

    expect((await second.engine.sync()).kind).toBe('conflict');
    expect(cloud.row).toEqual(before);
  });

  it('does not act on a cloud answer older than a version this device already knows', async () => {
    const { cloud, shared, makeWindow } = twoWindows(['a']);
    const win = makeWindow();
    await win.engine.sync(); // version 1
    cloud.otherDeviceSaves(['a', 'b']); // version 2 in the cloud
    win.win.titles = ['a', 'b'];
    // the other window uploaded version 3 and recorded it, but this window's read still returns version 2
    shared.meta = { userId: USER, baseVersion: 3, syncedFingerprint: fingerprint(backupOf(['a', 'b'])), lastSyncedAt: '2026-03-02T00:00:00Z' };
    const fetchesBefore = cloud.fetches;
    const pushesBefore = cloud.pushes;

    const outcome = await win.engine.sync();

    expect(outcome.kind).toBe('error');
    expect(win.win.titles).toEqual(['a', 'b']); // nothing was pulled over it
    expect(cloud.pushes).toBe(pushesBefore); // and nothing was uploaded
    expect(cloud.fetches).toBe(fetchesBefore + 2); // it read once more, then stopped
  });

  it('still asks when the cloud change came from another device', async () => {
    const { cloud, makeWindow } = twoWindows(['a']);
    const first = makeWindow();
    await first.engine.sync();
    cloud.otherDeviceSaves(['a', 'b']); // not recorded by any window of this device
    first.win.titles = ['a', 'b', 'c'];

    expect((await first.engine.sync()).kind).toBe('conflict');
  });

  it('ignores a saved record that is older, belongs to another account, or is empty', async () => {
    const { shared, makeWindow } = twoWindows(['a']);
    const first = makeWindow();
    await first.engine.sync();
    first.win.titles = ['a', 'b'];
    await first.engine.sync(); // saved record: version 2
    const newest = shared.meta!;

    shared.meta = { ...newest, baseVersion: 1, syncedFingerprint: 'old' };
    expect(first.engine.isDirty()).toBe(false); // kept its own (version 2)
    shared.meta = { ...newest, userId: 'someone-else', baseVersion: 99, syncedFingerprint: 'other' };
    expect(first.engine.isDirty()).toBe(false);
    shared.meta = null;
    expect(first.engine.isDirty()).toBe(false);
  });
});

describe('a different account on the same device (for example GitHub after an email account)', () => {
  it('treats it as a first sync for the new user: device tasks vs. cloud data of that user is a conflict, nothing is overwritten', async () => {
    const cloud = new FakeCloud();
    cloud.otherDeviceSaves(['github account data']);
    let meta: SyncMeta | null = { userId: 'email-user', baseVersion: 3, syncedFingerprint: fingerprint(backupOf(['mine'])), lastSyncedAt: null };
    const applied: BackupData[] = [];
    const engine = createSyncEngine('github-user', {
      remote: cloud,
      loadMeta: () => meta,
      saveMeta: (next) => { meta = next; },
      exportLocal: () => backupOf(['mine']),
      applyRemote: (data) => { applied.push(data); return { status: 'ok' }; },
      localIsEmpty: () => false,
    });
    expect((await engine.sync()).kind).toBe('conflict');
    expect(applied).toHaveLength(0);
    expect(cloud.pushes).toBe(0);
  });

  it('uploads when the new account has nothing yet, and when the device is empty takes that account\'s data', async () => {
    const empty = new FakeCloud();
    let meta: SyncMeta | null = { userId: 'email-user', baseVersion: 3, syncedFingerprint: 'old', lastSyncedAt: null };
    const engine = createSyncEngine('github-user', {
      remote: empty, loadMeta: () => meta, saveMeta: (next) => { meta = next; },
      exportLocal: () => backupOf(['mine']), applyRemote: () => ({ status: 'ok' }), localIsEmpty: () => false,
    });
    expect(await engine.sync()).toEqual({ kind: 'pushed' });
    expect(empty.row?.version).toBe(1);

    const full = new FakeCloud();
    full.otherDeviceSaves(['theirs']);
    let device: string[] = [];
    const second = createSyncEngine('github-user', {
      remote: full, loadMeta: () => null, saveMeta: () => {},
      exportLocal: () => backupOf(device), applyRemote: (data) => { device = data.tasks.map((t) => t.title); return { status: 'ok' }; }, localIsEmpty: () => device.length === 0,
    });
    expect(await second.sync()).toEqual({ kind: 'pulled' });
    expect(device).toEqual(['theirs']);
  });
});
