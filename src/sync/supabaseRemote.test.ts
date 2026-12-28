import { describe, expect, it, vi } from 'vitest';
import { createCloudProfiles } from './supabaseRemote.ts';
import { NoPlanError } from './syncPlan.ts';

type Client = Parameters<typeof createCloudProfiles>[0];
type Answer = { data: unknown; error: { message: string; code?: string } | null };
const none: Answer = { data: null, error: null };

/** Answers the three requests a delete can make, and notes their order and filters */
function fakeServer(answers: { delete?: Answer; plan?: Answer; read?: Answer }) {
  const asked: string[] = [];
  const query = (name: string, answer: Answer) => {
    const filters: string[] = [];
    const builder = {
      eq: (column: string, value: string) => { filters.push(`${column}=${value}`); return builder; },
      select: () => builder,
      maybeSingle: () => builder,
      then: (done: (value: Answer) => unknown) => { asked.push(`${name} ${filters.join(' ')}`.trim()); return Promise.resolve(answer).then(done); },
    };
    return builder;
  };
  const client = {
    from: () => ({
      delete: () => query('delete', answers.delete ?? { data: [], error: null }),
      select: () => query('read', answers.read ?? none),
    }),
    rpc: (name: string) => query(name, answers.plan ?? { data: true, error: null }),
  } as unknown as Client;
  return { asked, remove: () => createCloudProfiles(client, 'u1').remove('work') };
}
const ROW = 'user_id=u1 profile_id=work';

describe('deleting a profile\'s cloud copy', () => {
  it('is done when the delete itself returned the row', async () => {
    const { asked, remove } = fakeServer({ delete: { data: [{ profile_id: 'work' }], error: null } });
    await expect(remove()).resolves.toBeUndefined();
    expect(asked).toEqual([`delete ${ROW}`]);
  });

  it('nothing removed and a current plan: there was no copy, so it is done', async () => {
    const { asked, remove } = fakeServer({});
    await expect(remove()).resolves.toBeUndefined();
    expect(asked, 'the plan first, then the row').toEqual([`delete ${ROW}`, 'has_sync_plan', `read ${ROW}`]);
  });

  it('nothing removed on a server without plans: done as before', async () => {
    const { remove } = fakeServer({ plan: { data: null, error: { message: 'Could not find the function', code: 'PGRST202' } } });
    await expect(remove()).resolves.toBeUndefined();
  });

  it('nothing removed and no plan: the copy may only be hidden, so it is not called gone', async () => {
    const { remove } = fakeServer({ plan: { data: false, error: null } });
    await expect(remove()).rejects.toBeInstanceOf(NoPlanError);
  });

  it('nothing removed and the plan is unknown: not called gone either', async () => {
    for (const plan of [{ data: null, error: { message: 'boom', code: '500' } }, { data: null, error: { message: 'Failed to fetch' } }, none, { data: 'true', error: null }]) {
      await expect(fakeServer({ plan }).remove()).rejects.toThrow('did not say whether its copy is gone');
    }
  });

  it('a plan renewed right after the delete: the copy is seen, so it is not called gone', async () => {
    const { remove } = fakeServer({ read: { data: { profile_id: 'work' }, error: null } });
    await expect(remove()).rejects.toThrow('still there');
  });

  it('a delete or a check that fails is passed on', async () => {
    await expect(fakeServer({ delete: { data: null, error: { message: 'no delete' } } }).remove()).rejects.toThrow('no delete');
    await expect(fakeServer({ read: { data: null, error: { message: 'no read' } } }).remove()).rejects.toThrow('no read');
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
          gt: (_column: string, id: string) => { after = id; return builder; },
          order: () => builder,
          limit: async (size: number) => {
            pages.push(after);
            const left = ids.filter((id) => id > after);
            return { count: left.length, data: left.slice(0, Math.min(size, serverLimit)).map((id) => ({ profile_id: id, profile_name: id, profile_color: '#ff0000', profile_updated_at: 'now' })), error: null };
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
