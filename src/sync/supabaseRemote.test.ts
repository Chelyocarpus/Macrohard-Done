import { describe, expect, it, vi } from 'vitest';
import { createCloudProfiles, createRemoteProfile } from './supabaseRemote.ts';
import { RefusedError } from './syncEngine.ts';

type Client = Parameters<typeof createCloudProfiles>[0];
type Answer = { data: unknown; error: { message: string; code?: string } | null; count?: number | null };

/** A server whose functions all give `answer`, and the calls it got */
function functions(answer: Answer) {
  const calls: [string, unknown][] = [];
  const client = { rpc: async (name: string, args: unknown) => { calls.push([name, args]); return answer; } } as unknown as Client;
  const label = { name: 'Work', color: '#ff0000', updatedAt: '2027-01-01T00:00:00.000Z' };
  return { calls, client, label, remote: createRemoteProfile(client, 'u1', 'work', () => label) };
}
const gives = (data: unknown) => functions({ data, error: null });
const fails = (code: string | undefined, message = 'boom') => functions({ data: null, error: { message, code } });

describe('deleting a profile in the account', () => {
  it('is done when the server says that it is gone, or that there was none', async () => {
    for (const data of ['deleted', 'missing']) {
      const { calls, client } = gives(data);
      await createCloudProfiles(client, 'u1').remove('work');
      expect(calls).toEqual([['delete_sync_profile', { p_user_id: 'u1', p_profile_id: 'work' }]]);
    }
  });

  it('is never called done after any other answer', async () => {
    for (const data of [null, '', true]) await expect(createCloudProfiles(gives(data).client, 'u1').remove('work')).rejects.toThrow('did not say');
    await expect(createCloudProfiles(fails('57014').client, 'u1').remove('work')).rejects.toThrow('boom');
  });
});

describe('saving to the account', () => {
  const seen = { generation: 'g', seq: 4 };
  const changes = [{ kind: 'task', id: 'a', data: '{}' }, { kind: 'list', id: 'b', data: null }] as const;

  it('says what this device has seen, and what was deleted', async () => {
    const { calls, remote } = gives({ status: 'saved', generation: 'g', seq: 6 });
    expect(await remote.save(seen, changes)).toEqual({ status: 'saved', generation: 'g', seq: 6 });
    expect(calls).toEqual([['save_sync_items', { p_user_id: 'u1', p_profile_id: 'work', p_generation: 'g', p_base: 4, p_items: [{ kind: 'task', id: 'a', data: '{}' }, { kind: 'list', id: 'b', deleted: true }] }]]);
  });

  it('passes a refusal on', async () => {
    for (const status of ['behind', 'missing', 'deleted', 'no-plan', 'full', 'item-size']) expect(await gives({ status }).remote.save(seen, changes)).toEqual({ status });
  });

  it('does not count as saved with another number, or an answer nobody knows', async () => {
    for (const data of [{ status: 'saved', generation: 'g', seq: 5 }, { status: 'saved', generation: 'h', seq: 6 }, { status: 'saved' }, { status: 'new' }, null]) {
      await expect(gives(data).remote.save(seen, changes)).rejects.toThrow('The server');
    }
  });

  it('is certain that nothing was saved only when the database itself says so', async () => {
    for (const code of ['42501', '57014']) await expect(fails(code).remote.save(seen, changes)).rejects.toBeInstanceOf(RefusedError);
    for (const code of ['08006', '504', undefined]) await expect(fails(code).remote.save(seen, changes)).rejects.not.toBeInstanceOf(RefusedError);
    for (const code of ['PGRST202', '42P01']) await expect(fails(code).remote.save(seen, changes)).rejects.toThrow('supabase/schema.sql');
  });

  it('makes a profile with its name, and brings a deleted one back only when asked to', async () => {
    const { calls, remote } = gives({ status: 'saved', generation: 'g', seq: 0 });
    expect(await remote.create(true)).toEqual({ status: 'saved', generation: 'g', seq: 0 });
    expect(calls).toEqual([['save_sync_profile', { p_user_id: 'u1', p_profile_id: 'work', p_name: 'Work', p_color: '#ff0000', p_label_updated_at: '2027-01-01T00:00:00.000Z', p_restore: true }]]);
    expect(await gives({ status: 'deleted' }).remote.create(false)).toEqual({ status: 'deleted' });
    await expect(gives({ status: 'behind' }).remote.create(false)).rejects.toThrow('does not understand');
  });
});

describe('reading the items of a profile', () => {
  /** Holds items numbered 1 to `amount` and answers at most `serverLimit` of them at once */
  function items(amount: number, serverLimit = 1000, withCount = true) {
    const pages: number[] = [];
    const client = {
      from: () => {
        let after = 0;
        const builder = {
          select: () => builder, eq: () => builder, order: () => builder,
          gt: (_column: string, seq: number) => { after = seq; return builder; },
          limit: async (size: number) => {
            pages.push(after);
            const left = Array.from({ length: amount }, (_, n) => n + 1).filter((seq) => seq > after);
            return { count: withCount ? left.length : null, error: null, data: left.slice(0, Math.min(size, serverLimit)).map((seq) => ({ kind: 'task', item_id: `t${seq}`, data: seq % 2 ? '{}' : null, seq })) };
          },
        };
        return builder;
      },
    } as unknown as Client;
    return { pages, read: (seq: number) => createRemoteProfile(client, 'u1', 'work', () => { throw new Error('not needed'); }).readItems(seq) };
  }

  it('reads all of them in pages, also from a server that answers fewer than asked for', async () => {
    expect((await items(1100).read(0)).map((item) => item.seq)).toEqual(Array.from({ length: 1100 }, (_, n) => n + 1));
    const { pages, read } = items(25, 10);
    expect(await read(3)).toHaveLength(22);
    expect(pages).toEqual([3, 13, 23]);
  });

  it('keeps deleted ones apart', async () => {
    expect(await items(2).read(0)).toEqual([{ key: 'task:t1', data: '{}', seq: 1 }, { key: 'task:t2', data: null, seq: 2 }]);
  });

  it('never takes a part for all', async () => {
    await expect(items(5, 0).read(0)).rejects.toThrow('not all of it');
    await expect(items(5, 1000, false).read(0)).rejects.toThrow('not all of it');
  });
});

describe('listing the profiles of an account', () => {
  /** Holds `count` profiles, answers in pages, and notes where each page started */
  function fakeAccount(count: number, serverLimit = 1000) {
    const ids = Array.from({ length: count }, (_, i) => `p${String(i).padStart(5, '0')}`);
    const pages: string[] = [];
    const client = {
      from: () => {
        let after = '';
        const builder = {
          select: () => builder,
          eq: () => builder,
          is: () => builder,
          gt: (_column: string, id: string) => { after = id; return builder; },
          order: () => builder,
          limit: async (size: number) => {
            pages.push(after);
            const left = ids.filter((id) => id > after);
            return { count: left.length, data: left.slice(0, Math.min(size, serverLimit)).map((id) => ({ profile_id: id, name: id, color: '#ff0000', label_updated_at: 'now' })), error: null };
          },
        };
        return builder;
      },
    } as unknown as Client;
    return { pages, list: () => createCloudProfiles(client, 'u1').list() };
  }

  it('reads all of them, page by page, without repeating or missing one', async () => {
    const { pages, list } = fakeAccount(1100);
    const { profiles, complete } = await list();
    expect(new Set(profiles.map((p) => p.id)).size).toBe(1100);
    expect(profiles).toHaveLength(1100);
    expect(complete).toBe(true);
    expect(pages).toEqual(['', 'p00499', 'p00999']);
  });

  it('reads all of them from a server that answers fewer rows than asked for', async () => {
    const { profiles, complete } = await fakeAccount(250, 100).list();
    expect(new Set(profiles.map((p) => p.id)).size).toBe(250);
    expect(complete).toBe(true);
  });

  it('an account with no profiles is complete after one request', async () => {
    const { pages, list } = fakeAccount(0);
    expect(await list()).toEqual({ profiles: [], complete: true });
    expect(pages).toHaveLength(1);
  });

  it('a server that keeps rows back is not called complete', async () => {
    const { profiles, complete } = await fakeAccount(5, 0).list();
    expect(profiles).toHaveLength(0);
    expect(complete).toBe(false);
  });

  it('asks for no further page when the first ones took too long, and says so', async () => {
    const now = vi.spyOn(Date, 'now');
    try {
      let time = 0;
      now.mockImplementation(() => (time += 11_000));
      const { pages, list } = fakeAccount(3000);
      expect((await list()).complete).toBe(false);
      expect(pages.length).toBeLessThan(3);
    } finally { now.mockRestore(); }
  });

  it('stops after a fixed number of pages and says that some are missing', async () => {
    const { pages, list } = fakeAccount(6000);
    const { profiles, complete } = await list();
    expect(pages).toHaveLength(10);
    expect(profiles).toHaveLength(5000);
    expect(complete).toBe(false);
  });
});
