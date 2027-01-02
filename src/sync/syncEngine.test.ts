import { describe, expect, it } from 'vitest';
import type { Task, TaskList } from '../types/index.ts';
import type { CleanData } from '../utils/backup.ts';
import { createSyncEngine, RefusedError, type RemoteItem, type RemoteProfile, type SyncDeps, type SyncRecord, type SyncToken } from './syncEngine.ts';
import { rowKey } from './rows.ts';

const at = (minute: number) => new Date(Date.UTC(2027, 0, 1, 0, minute));
const task = (id: string, more: Partial<Task> = {}): Task => ({
  id, title: id, completed: false, important: false, pinned: false, pinnedGlobally: false, myDay: false, listId: 'all', order: 0,
  categoryIds: [], steps: [], notes: '', createdAt: at(0), updatedAt: at(0), ...more,
});
const list = (id: string, more: Partial<TaskList> = {}): TaskList => ({ id, name: id, isSystem: false, taskCount: 0, groupId: null, order: 0, createdAt: at(0), ...more });
const data = (more: Partial<CleanData> = {}): CleanData => ({ tasks: [], lists: [], listGroups: [], categories: [], customTimePresets: [], disabledBuiltInPresets: [], ...more });

/** The server by the rules of supabase/schema.sql, in memory */
function createServer() {
  const server = {
    profile: null as null | { generation: string; seq: number; size: number; deleted: boolean },
    items: new Map<string, RemoteItem>(),
    plan: true,
    saves: [] as string[][],
    /** Runs inside the next call of that name: before it, or after it took effect */
    before: {} as Partial<Record<keyof RemoteProfile, () => void | Promise<void>>>,
    after: {} as Partial<Record<keyof RemoteProfile, () => void | Promise<void>>>,
    generations: 0,
    delete: () => {
      if (!server.profile) return;
      server.items.clear();
      server.profile = { ...server.profile, seq: server.profile.seq + 1, size: 0, deleted: true };
    },
    ids: () => [...server.items.values()].filter((item) => item.data !== null).map((item) => item.key).sort(),
    item: (key: string) => JSON.parse(server.items.get(key)?.data ?? 'null') as Record<string, unknown> | null,
  };
  const hook = async (when: 'before' | 'after', name: keyof RemoteProfile) => {
    const run = server[when][name];
    delete server[when][name];
    await run?.();
  };
  const wrapped = <A extends unknown[], T>(name: keyof RemoteProfile, work: (...args: A) => T) => async (...args: A): Promise<T> => {
    await hook('before', name);
    const answer = work(...args);
    await hook('after', name);
    return answer;
  };
  const point = () => ({ generation: server.profile!.generation, seq: server.profile!.seq });
  const remote: RemoteProfile = {
    read: wrapped('read', () => (server.plan && server.profile ? { ...server.profile } : null)),
    readItems: wrapped('readItems', (seq) => (server.plan ? [...server.items.values()].filter((item) => item.seq > seq).sort((a, b) => a.seq - b.seq) : [])),
    create: wrapped('create', (restore) => {
      if (!server.plan) return { status: 'no-plan' as const };
      server.profile ??= { generation: `g${++server.generations}`, seq: 0, size: 0, deleted: false };
      if (server.profile.deleted && !restore) return { status: 'deleted' as const };
      if (server.profile.deleted) server.profile = { ...server.profile, generation: `g${++server.generations}`, deleted: false };
      return { status: 'saved' as const, ...point() };
    }),
    save: wrapped('save', (seen, changes) => {
      if (!server.plan) return { status: 'no-plan' as const };
      if (!server.profile) return { status: 'missing' as const };
      if (server.profile.deleted) return { status: 'deleted' as const };
      if (server.profile.generation !== seen.generation || server.profile.seq !== seen.seq) return { status: 'behind' as const };
      server.saves.push(changes.map((change) => rowKey(change.kind, change.id) + (change.data === null ? ' deleted' : '')));
      for (const { kind, id, data: item } of changes) {
        const key = rowKey(kind, id);
        server.profile = { ...server.profile, seq: server.profile.seq + 1, size: server.profile.size + 100 };
        server.items.set(key, { key, data: item, seq: server.profile.seq });
      }
      return { status: 'saved' as const, ...point() };
    }),
  };
  return { server, remote };
}
type Server = ReturnType<typeof createServer>;

/** One device: what its storage holds, and an engine */
function createDevice(from: Server, start: CleanData = data(), userId = 'ann') {
  const device = {
    data: start,
    record: null as SyncRecord | null,
    token: null as SyncToken | null,
    storageFull: false,
    recordsBroken: false,
    undoCopies: 0,
    replaced: 0,
    steps: [] as string[],
  };
  let stamps = 0;
  const deps: SyncDeps = {
    remote: from.remote,
    records: {
      load: async () => { if (device.recordsBroken) throw new Error('no database'); return device.record; },
      save: async (record) => { if (device.recordsBroken) throw new Error('no database'); device.steps.push('record'); device.record = record; },
    },
    token: {
      read: () => device.token,
      replace: (before, next) => {
        if (device.token?.stamp !== before?.stamp) return false;
        device.steps.push('token');
        device.token = next;
        return true;
      },
    },
    local: {
      current: () => device.data,
      settle: () => !device.storageFull,
      replace: (next, { saveUndoCopy }) => {
        if (device.storageFull) return { status: 'failed', reason: 'full' };
        device.steps.push('data');
        device.data = next;
        device.replaced += 1;
        if (saveUndoCopy) device.undoCopies += 1;
        return { status: 'ok' };
      },
    },
    alone: (work) => work(),
    newStamp: () => `${userId}-${++stamps}-${Math.random()}`,
  };
  const open = (as = userId) => createSyncEngine(as, deps);
  const engine = open();
  const change = (more: Partial<CleanData>) => { device.data = { ...device.data, ...more }; };
  const titles = () => device.data.tasks.map((item) => item.title).sort();
  return Object.assign(device, { engine, open, change, titles });
}

/** Two devices of one account that hold the same */
async function pair(start: CleanData) {
  const world = createServer();
  const one = createDevice(world, start);
  const two = createDevice(world);
  await one.engine.sync();
  await two.engine.sync();
  world.server.saves.length = 0;
  return { ...world, one, two };
}

describe('sync between devices', () => {
  it('sends everything once, and then nothing', async () => {
    const world = createServer();
    const one = createDevice(world, data({ tasks: [task('a', { listId: 'shop' })], lists: [list('shop')] }));
    expect(one.engine.isDirty()).toBe(true);
    expect(await one.engine.sync()).toEqual({ kind: 'pushed' });
    expect(world.server.saves).toEqual([['list:shop', 'task:a']]); // the list before its task
    expect(one.engine.isDirty()).toBe(false);
    expect(one.engine.syncedPoint()).toEqual({ generation: 'g1', seq: 2 });
    expect(await one.engine.sync()).toEqual({ kind: 'up-to-date' });
    expect(world.server.saves).toHaveLength(1);
  });

  it('gives a new device everything, and sends only what changed afterwards', async () => {
    const { one, two, server } = await pair(data({ tasks: [task('a'), task('b')] }));
    expect(two.titles()).toEqual(['a', 'b']);
    two.change({ tasks: [task('a', { title: 'A!', updatedAt: at(5) }), two.data.tasks[1], task('c')] });
    expect(await two.engine.sync()).toEqual({ kind: 'pushed' });
    expect(server.saves).toEqual([['task:a', 'task:c']]);
    expect(await one.engine.sync()).toEqual({ kind: 'pulled' });
    expect(one.titles()).toEqual(['A!', 'b', 'c']);
    expect(server.saves).toHaveLength(1);
    expect(one.undoCopies).toBe(0);
  });

  it('passes on a deletion, and never undoes it', async () => {
    const { one, two, server } = await pair(data({ tasks: [task('a'), task('b')] }));
    one.change({ tasks: [task('a')] });
    await one.engine.sync();
    expect(server.saves).toEqual([['task:b deleted']]);
    two.change({ tasks: [...two.data.tasks, task('c')] });
    await two.engine.sync();
    await one.engine.sync();
    expect(two.titles()).toEqual(['a', 'c']);
    expect(one.titles()).toEqual(['a', 'c']);
  });

  it('joins changes that both made while offline', async () => {
    const { one, two } = await pair(data({ tasks: [task('a')] }));
    one.change({ tasks: [task('a', { title: 'New title', updatedAt: at(3) })] });
    two.change({ tasks: [task('a', { important: true, updatedAt: at(4) })] });
    await one.engine.sync();
    expect(await two.engine.sync()).toEqual({ kind: 'pushed' });
    await one.engine.sync();
    for (const device of [one, two]) expect(device.data.tasks).toMatchObject([{ title: 'New title', important: true }]);
  });

  it('catches up when the other device saves in the middle of a sync', async () => {
    const { one, two, server } = await pair(data({ tasks: [task('a')] }));
    one.change({ tasks: [...one.data.tasks, task('one')] });
    two.change({ tasks: [...two.data.tasks, task('two')] });
    server.before.save = async () => { await two.engine.sync(); };
    expect(await one.engine.sync()).toEqual({ kind: 'pushed' });
    expect(one.titles()).toEqual(['a', 'one', 'two']);
    expect(server.ids()).toEqual(['task:a', 'task:one', 'task:two']);
  });

  it('gives up after a few rounds when others never stop saving', async () => {
    const { one, server } = await pair(data({ tasks: [task('a')] }));
    one.change({ tasks: [] });
    let saves = 0;
    const busy = () => { saves += 1; server.profile = { ...server.profile!, seq: server.profile!.seq + 1 }; server.items.set('task:x', { key: 'task:x', data: JSON.stringify(task('x', { order: saves })), seq: server.profile.seq }); server.before.save = busy; };
    server.before.save = busy;
    expect(await one.engine.sync()).toMatchObject({ kind: 'error', message: expect.stringContaining('Other devices') });
    expect(saves).toBe(4);
  });

  it('keeps an edit made while it waits for the server', async () => {
    const { one, server } = await pair(data({ tasks: [task('a')] }));
    one.change({ tasks: [task('a'), task('b')] });
    server.after.save = () => { one.change({ tasks: [...one.data.tasks, task('late')] }); };
    await one.engine.sync();
    expect(one.engine.isDirty()).toBe(true);
    expect(one.engine.syncedPoint()).toBeNull();
    await one.engine.sync();
    expect(server.ids()).toEqual(['task:a', 'task:b', 'task:late']);
  });
});

describe('when something is lost or stops halfway', () => {
  it('finds out after a lost answer that the save went through, and sends nothing twice', async () => {
    const { one, server } = await pair(data({ tasks: [task('a')] }));
    one.change({ tasks: [task('a'), task('b')] });
    server.after.save = () => { throw new Error('connection lost'); };
    expect(await one.engine.sync()).toMatchObject({ kind: 'unknown', message: expect.stringContaining('connection lost') });
    expect(await one.engine.sync()).toEqual({ kind: 'up-to-date' });
    expect(server.saves).toHaveLength(1);
  });

  it('says that nothing was saved when the server is certain about it', async () => {
    const { one, server } = await pair(data({ tasks: [task('a')] }));
    one.change({ tasks: [] });
    server.before.save = () => { throw new RefusedError('not like this'); };
    expect(await one.engine.sync()).toEqual({ kind: 'error', message: 'not like this' });
  });

  it('deletes nothing in the account when this device lost its data', async () => {
    const { one, server } = await pair(data({ tasks: [task('a')] }));
    one.change({ tasks: [] });
    one.token = null; // goes with the data, see forgetSync
    expect(await one.open().sync()).toEqual({ kind: 'pulled' });
    expect(one.titles()).toEqual(['a']);
    expect(server.ids()).toEqual(['task:a']);
  });

  it('joins both and deletes nothing when only the record is lost, or belongs to another sync', async () => {
    for (const lose of [(device: ReturnType<typeof createDevice>) => { device.record = null; }, (device: ReturnType<typeof createDevice>) => { device.record = { ...device.record!, stamp: 'other' }; }, (device: ReturnType<typeof createDevice>) => { device.recordsBroken = true; }]) {
      const { one, server } = await pair(data({ tasks: [task('a'), task('b')] }));
      one.change({ tasks: [task('a'), task('c')] });
      lose(one);
      expect(await one.open().sync()).toEqual({ kind: 'pushed' });
      expect(one.titles()).toEqual(['a', 'b', 'c']);
      expect(server.ids()).toEqual(['task:a', 'task:b', 'task:c']);
    }
  });

  it('works without a database in the browser, as long as the page is open', async () => {
    const world = createServer();
    const one = createDevice(world, data({ tasks: [task('a'), task('b')] }));
    one.recordsBroken = true;
    await one.engine.sync();
    one.change({ tasks: [task('a')] });
    await one.engine.sync();
    expect(world.server.ids()).toEqual(['task:a']);
  });

  it('saves the data before the record, and the record before its note', async () => {
    const { one, two } = await pair(data({ tasks: [task('a')] }));
    one.change({ tasks: [task('a'), task('b')] });
    await one.engine.sync();
    two.steps.length = 0;
    await two.engine.sync();
    expect(two.steps).toEqual(['data', 'record', 'token']);
  });

  it('joins both when the server was set back to an older copy', async () => {
    const { one, server } = await pair(data({ tasks: [task('a')] }));
    const [profile, items] = [{ ...server.profile! }, new Map(server.items)];
    one.change({ tasks: [task('a'), task('b')] });
    await one.engine.sync();
    server.profile = profile;
    server.items = items;
    expect(await one.engine.sync()).toEqual({ kind: 'pushed' });
    expect(server.ids()).toEqual(['task:a', 'task:b']);
    expect(one.titles()).toEqual(['a', 'b']);
  });

  it('uploads nothing that is not saved on this device', async () => {
    const { one, server } = await pair(data({ tasks: [task('a')] }));
    one.change({ tasks: [] });
    one.storageFull = true;
    expect((await one.engine.sync()).kind).toBe('error');
    expect(server.saves).toEqual([]);
  });

  it('starts over when another window synced meanwhile', async () => {
    const { one, server } = await pair(data({ tasks: [task('a')] }));
    const otherWindow = one.open();
    one.change({ tasks: [task('a'), task('b')] });
    server.after.save = async () => { await otherWindow.sync(); };
    await one.engine.sync();
    expect(server.ids()).toEqual(['task:a', 'task:b']);
    expect(server.saves).toHaveLength(1);
    expect(one.engine.isDirty()).toBe(false);
  });

  it('records each portion of a large upload, so it goes on from there', async () => {
    const world = createServer();
    const one = createDevice(world, data({ tasks: Array.from({ length: 1200 }, (_, n) => task(`t${n}`)) }));
    world.server.after.save = () => { world.server.before.save = () => { throw new Error('offline'); }; };
    expect((await one.engine.sync()).kind).toBe('unknown');
    expect(one.record?.seq).toBe(500);
    await one.engine.sync();
    expect(world.server.saves.map((save) => save.length)).toEqual([500, 500, 200]);
  });

  it('stops when the person signs out', async () => {
    for (const call of ['read', 'readItems'] as const) {
      const { one, two, server } = await pair(data({ tasks: [task('a')] }));
      one.change({ tasks: [task('a'), task('b')] });
      await one.engine.sync();
      server.after[call] = () => { two.engine.cancel(); };
      two.change({ tasks: [] });
      expect((await two.engine.sync()).kind).toBe('error');
      expect(two.data.tasks).toEqual([]);
      expect(server.saves).toHaveLength(1);
    }
  });

  it('shares one run between overlapping calls', async () => {
    const { one, server } = await pair(data({ tasks: [task('a')] }));
    one.change({ tasks: [] });
    await Promise.all([one.engine.sync(), one.engine.sync()]);
    expect(server.saves).toHaveLength(1);
  });
});

describe('data on both sides that never met', () => {
  async function conflict() {
    const world = createServer();
    await createDevice(world, data({ tasks: [task('cloud')], lists: [list('work')] })).engine.sync();
    const one = createDevice(world, data({ tasks: [task('here'), task('here-too')] }));
    return { ...world, one };
  }

  it('asks, and changes nothing until there is an answer', async () => {
    const { one, server } = await conflict();
    expect(await one.engine.sync()).toEqual({ kind: 'conflict', account: { tasks: 1, lists: 1 }, device: { tasks: 2, lists: 0 } });
    expect([one.replaced, one.token, server.saves.length]).toEqual([0, null, 1]);
  });

  it.each([
    ['combine', ['cloud', 'here', 'here-too'], 1],
    ['cloud', ['cloud'], 1],
    ['device', ['here', 'here-too'], 0],
  ] as const)('%s: both sides then hold the same', async (choice, expected, undoCopies) => {
    const { one, server } = await conflict();
    await one.engine.sync();
    expect(['pushed', 'pulled']).toContain((await one.engine.resolve(choice)).kind);
    expect(one.titles()).toEqual(expected);
    expect(server.ids().filter((key) => key.startsWith('task:')).map((key) => key.slice(5))).toEqual(expected);
    expect(one.undoCopies).toBe(undoCopies);
    expect(await one.engine.sync()).toEqual({ kind: 'up-to-date' });
  });

  it('does not ask when both hold the same', async () => {
    const world = createServer();
    await createDevice(world, data({ tasks: [task('a')] })).engine.sync();
    expect(await createDevice(world, data({ tasks: [task('a')] })).engine.sync()).toEqual({ kind: 'up-to-date' });
  });

  it('asks again for another account', async () => {
    const { one } = await pair(data({ tasks: [task('a')] }));
    const other = createServer();
    await createDevice(other, data({ tasks: [task('bob')] }), 'bob').engine.sync();
    const device = createDevice(other, one.data, 'bob');
    device.token = one.token;
    device.record = one.record;
    expect((await device.engine.sync()).kind).toBe('conflict');
  });
});

describe('a deleted profile', () => {
  it('neither comes back nor goes here until the person decides', async () => {
    const { one, server } = await pair(data({ tasks: [task('a')] }));
    server.delete();
    one.change({ tasks: [task('a'), task('b')] });
    expect(await one.engine.sync()).toEqual({ kind: 'deleted', empty: false });
    expect(one.titles()).toEqual(['a', 'b']);
    expect(server.ids()).toEqual([]);
    expect(await one.engine.restore()).toEqual({ kind: 'pushed' });
    expect(server.ids()).toEqual(['task:a', 'task:b']);
  });

  it('says so when it is deleted right before a save, and when nothing is in it here', async () => {
    const { one, server } = await pair(data({ tasks: [task('a')] }));
    one.change({ tasks: [] });
    server.before.save = server.delete;
    expect(await one.engine.sync()).toEqual({ kind: 'deleted', empty: true });
  });

  it('joins a device that missed both the deletion and the return', async () => {
    const { one, two, server } = await pair(data({ tasks: [task('a'), task('b')] }));
    server.delete();
    one.change({ tasks: [task('a')] });
    await one.engine.restore();
    two.change({ tasks: [...two.data.tasks, task('c')] });
    await two.engine.sync();
    expect(two.titles()).toEqual(['a', 'b', 'c']); // nothing is taken for deleted
    expect(server.ids()).toEqual(['task:a', 'task:b', 'task:c']);
  });
});

describe('a plan that ended', () => {
  it('is never taken for an empty account', async () => {
    for (const call of [null, 'read'] as const) {
      const { one, server } = await pair(data({ tasks: [task('a')] }));
      const before = one.titles();
      if (call) server.after[call] = () => { server.plan = false; };
      else server.plan = false;
      server.profile = { ...server.profile!, seq: server.profile!.seq + 1 };
      const outcome = await one.engine.sync();
      expect(outcome.kind).toBe(call ? 'error' : 'no-plan');
      expect(one.titles()).toEqual(before);
    }
  });

  it('is reported when it ends right before a save', async () => {
    const { one, server } = await pair(data({ tasks: [task('a')] }));
    one.change({ tasks: [] });
    server.before.save = () => { server.plan = false; };
    expect(await one.engine.sync()).toEqual({ kind: 'no-plan' });
  });
});

describe('unusual data', () => {
  it('names an item that is too large and syncs the rest', async () => {
    const world = createServer();
    const one = createDevice(world, data({ tasks: [task('big', { title: 'My novel', notes: 'x'.repeat(1_000_001) }), task('a')] }));
    expect(await one.engine.sync()).toMatchObject({ kind: 'error', message: expect.stringContaining('My novel') });
    expect(world.server.ids()).toEqual(['task:a']);
    expect(one.titles()).toEqual(['My novel', 'a']);
  });

  it('leaves what a newer app added to an item alone, until the item is edited here', async () => {
    const { one, two, server } = await pair(data({ tasks: [task('a')] }));
    const row = server.items.get('task:a')!;
    server.profile = { ...server.profile!, seq: server.profile!.seq + 1 };
    server.items.set('task:a', { ...row, seq: server.profile.seq, data: JSON.stringify({ ...JSON.parse(row.data!), future: 1 }) });
    expect(await two.engine.sync()).toEqual({ kind: 'up-to-date' });
    one.change({ tasks: [...one.data.tasks, task('b')] });
    await one.engine.sync();
    expect(server.saves).toEqual([['task:b']]);
    expect(server.item('task:a')).toMatchObject({ future: 1 });
  });

  it('replaces ids the server would refuse, the same way on every device', async () => {
    const id = 'ü'.repeat(300);
    const world = createServer();
    const one = createDevice(world, data({ tasks: [task('a', { listId: id })], lists: [list(id)] }));
    const two = createDevice(world, data({ tasks: [task('a', { listId: id })], lists: [list(id)] }));
    await one.engine.sync();
    expect(one.data.tasks[0].listId).toBe(one.data.lists[0].id);
    expect(one.data.lists[0].id).toMatch(/^import-[a-z0-9-]+$/);
    expect((await two.engine.sync()).kind).toBe('pulled');
    expect(two.data.lists).toEqual(one.data.lists);
  });

  it('reports an account that could not be read', async () => {
    const { one, server } = await pair(data({ tasks: [task('a')] }));
    server.before.read = () => { throw new Error('offline'); };
    expect(await one.engine.sync()).toEqual({ kind: 'error', message: "The account can't be reached (offline)." });
  });
});
