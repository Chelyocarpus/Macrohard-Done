import { describe, expect, it } from 'vitest';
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
