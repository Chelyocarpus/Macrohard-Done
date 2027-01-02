import { createClient, type RealtimeChannel } from '@supabase/supabase-js';
import { makeAccount, newEmail, type Rest } from '../support/account.ts';
import { sql } from '../support/db.ts';
import { call, gone, readSince, saveItems, saveProfile, sendItems, task, type Saved } from '../support/rows.ts';
import { expect, test } from '../support/test.ts';

// The tables with one row per item, asked directly: the app does not use them yet

const SERVER = process.env.E2E_SUPABASE_URL ?? '';
const ANON_KEY = process.env.E2E_SUPABASE_ANON_KEY ?? '';

/** The size kept with the profile, and the one counted again from its rows */
const sizes = (api: Rest, profile = 'p') => sql(`select size, (select coalesce(sum(100 + octet_length(item_id) + coalesce(octet_length(data), 0)), 0) from public.sync_items i
  where i.user_id = p.user_id and i.profile_id = p.profile_id) from public.sync_profiles p where user_id = '${api.userId}' and profile_id = '${profile}'`).split('|').map(Number);

test('a device gets exactly what is new: added, changed and deleted items', async ({ request }) => {
  const api = await makeAccount(request, newEmail('rows'));
  const empty = await saveProfile(api, 'p');
  expect(empty).toMatchObject({ status: 'saved', seq: 0, name: 'Personal' });

  // Characters that a jsonb column would refuse
  const odd = JSON.stringify({ title: 'a\u0000b \ud800 ü 😀' });
  const first = await saveItems(api, 'p', empty, [task('a'), task('b'), { kind: 'tag', id: 'a', data: odd }]);
  expect(first).toEqual({ status: 'saved', generation: empty.generation, seq: 3 });
  const second = await saveItems(api, 'p', first, [task('b', 'New title'), gone('a')]);
  expect(second.seq).toBe(5);

  expect(await readSince(api, 'p', 3)).toEqual([
    { kind: 'task', item_id: 'b', data: JSON.stringify({ id: 'b', title: 'New title' }), seq: 4 },
    { kind: 'task', item_id: 'a', data: null, seq: 5 },
  ]);
  expect(await readSince(api, 'p', 0, 1), 'page by page').toHaveLength(3);
  expect((await readSince(api, 'p', 0))[0]).toEqual({ kind: 'tag', item_id: 'a', data: odd, seq: 3 });
  // A deleted item can come back
  expect(await saveItems(api, 'p', second, [task('a', 'Back')])).toMatchObject({ status: 'saved', seq: 6 });
  expect(await readSince(api, 'p', 5)).toMatchObject([{ item_id: 'a', data: JSON.stringify({ id: 'a', title: 'Back' }) }]);
  const [kept, counted] = sizes(api);
  expect(kept).toBe(counted);
});

test('a device that has not seen the newest change is refused, also when only its answer got lost', async ({ request }) => {
  const api = await makeAccount(request, newEmail('rows-behind'));
  const start = await saveProfile(api, 'p');
  const saved = await saveItems(api, 'p', start, [task('a', 'First')]);
  expect(await saveItems(api, 'p', start, [task('a', 'First')]), 'the same save again').toEqual({ ...saved, status: 'behind' });
  expect(await saveItems(api, 'p', { ...start, seq: 99 }, [task('a', 'Ahead')])).toMatchObject({ status: 'behind', seq: 1 });
  expect(await saveItems(api, 'p', { generation: crypto.randomUUID(), seq: 1 }, [task('a', 'Other generation')])).toMatchObject({ status: 'behind' });
  expect(await readSince(api, 'p', 0)).toMatchObject([{ data: JSON.stringify({ id: 'a', title: 'First' }), seq: 1 }]);
});

test('of many devices that save at once exactly one gets through', async ({ request }) => {
  const api = await makeAccount(request, newEmail('rows-race'));
  const made = await Promise.all(Array.from({ length: 8 }, () => saveProfile(api, 'p')));
  expect(new Set(made.map((answer) => answer.generation)).size, 'made once').toBe(1);
  const answers = await Promise.all(Array.from({ length: 12 }, (_, device) => saveItems(api, 'p', made[0], [task(`from-${device}`), task('shared', `${device}`)])));
  expect(answers.filter((answer) => answer.status === 'saved')).toHaveLength(1);
  expect(answers.filter((answer) => answer.status === 'behind')).toHaveLength(11);
  expect(await readSince(api, 'p', 0)).toHaveLength(2);
});

test('devices that keep saving at once lose nothing, and one that reads meanwhile misses nothing', async ({ request }) => {
  const api = await makeAccount(request, newEmail('rows-busy'));
  const start = await saveProfile(api, 'p');
  let writing = true;
  const device = async (name: string) => {
    let seen: Saved = start;
    for (let round = 0; round < 6; round++) {
      let tries = 0;
      do {
        seen = await saveItems(api, 'p', seen, [task(`${name}-${round}-x`), task(`${name}-${round}-y`), task('shared', `${name}-${round}`)]);
      } while (seen.status === 'behind' && ++tries < 200);
      expect(seen.status).toBe('saved');
    }
  };
  const reader = async () => {
    const known = new Map<string, number>();
    let seq = 0;
    for (let round = 0; round < 2000; round++) {
      const last = !writing;
      for (const row of await readSince(api, 'p', seq, 5)) {
        expect(row.seq).toBeGreaterThan(seq);
        seq = row.seq;
        known.set(row.item_id, row.seq);
      }
      if (last) break;
    }
    return known;
  };
  const reading = reader();
  await Promise.all(['a', 'b', 'c', 'd'].map(device)).finally(() => { writing = false; });
  const known = await reading;
  const all = await readSince(api, 'p', 0);
  expect(all).toHaveLength(4 * 6 * 2 + 1);
  expect([...known].sort()).toEqual(all.map((row) => [row.item_id, row.seq]).sort());
  expect(all.at(-1)?.seq).toBe(4 * 6 * 3);
  const [kept, counted] = sizes(api);
  expect(kept).toBe(counted);
});

test('an account cannot read or change rows of another one, and nobody writes past the functions', async ({ request }) => {
  const [ada, ben] = [await makeAccount(request, newEmail('rows-ada')), await makeAccount(request, newEmail('rows-ben'))];
  await saveItems(ada, 'p', await saveProfile(ada, 'p', { name: 'Ada' }), [task('a', 'Ada only')]);

  expect(await ben.get('sync_profiles?select=*')).toEqual([]);
  expect(await ben.get(`sync_items?select=*&user_id=eq.${ada.userId}`)).toEqual([]);
  // The same profile and item ids are Ben's own
  expect(await saveItems(ben, 'p', { generation: crypto.randomUUID(), seq: 1 }, [task('a')])).toEqual({ status: 'missing' });
  expect((await call(ben, 'delete_sync_profile', { p_profile_id: 'p' })).body).toBe('deleted');
  await saveItems(ben, 'p', await saveProfile(ben, 'p', { name: 'Ben', restore: true }), [task('a', 'Ben only')]);
  expect((await call(ben, 'delete_sync_profile', { p_profile_id: 'p' })).body).toBe('deleted');

  for (const api of [ada, ben]) {
    for (const table of ['sync_profiles', 'sync_items']) {
      expect((await api.send('POST', table, { user_id: api.userId, profile_id: 'x' })).status).toBe(403);
      expect((await api.send('PATCH', `${table}?user_id=eq.${ada.userId}`, { seq: 99 })).status).toBe(403);
      expect((await api.send('DELETE', `${table}?user_id=eq.${ada.userId}`)).status).toBe(403);
    }
  }
  const headers = { apikey: ANON_KEY };
  for (const table of ['sync_profiles', 'sync_items']) expect((await request.get(`${SERVER}/rest/v1/${table}`, { headers })).status()).toBe(401);
  for (const [name, data] of Object.entries({
    save_sync_profile: { p_user_id: ada.userId, p_profile_id: 'p', p_name: 'x', p_color: '#000000', p_label_updated_at: '2026-01-01' },
    save_sync_items: { p_user_id: ada.userId, p_profile_id: 'p', p_generation: null, p_base: 0, p_items: [task('a')] },
    delete_sync_profile: { p_user_id: ada.userId, p_profile_id: 'p' },
    sync_allowed: {},
  })) expect((await request.post(`${SERVER}/rest/v1/rpc/${name}`, { headers, data })).status(), name).toBe(401);
  expect((await call(ada, 'signal_sync_change', {})).status, 'the trigger is no function to call').toBe(404);

  expect(await ada.get('sync_profiles?select=name,seq,deleted_at')).toEqual([{ name: 'Ada', seq: 1, deleted_at: null }]);
  expect(await readSince(ada, 'p', 0)).toMatchObject([{ data: JSON.stringify({ id: 'a', title: 'Ada only' }) }]);
});

test('what one account sends is refused when another one is signed in by then', async ({ request }) => {
  const [ada, ben] = [await makeAccount(request, newEmail('rows-was')), await makeAccount(request, newEmail('rows-is'))];
  const start = await saveProfile(ben, 'p', { name: 'Ben' });
  await saveItems(ben, 'p', start, [task('b')]);
  for (const p_user_id of [ada.userId, null]) {
    for (const [name, args] of Object.entries({
      save_sync_profile: { p_profile_id: 'new', p_name: 'Ada', p_color: '#000000', p_label_updated_at: '2026-01-01' },
      save_sync_items: { p_profile_id: 'p', p_generation: start.generation, p_base: 1, p_items: [task('a')] },
      delete_sync_profile: { p_profile_id: 'p' },
    })) expect(await call(ben, name, { ...args, p_user_id }), name).toMatchObject({ status: 403, body: { code: '42501' } });
  }
  expect(await ben.get('sync_profiles?select=name,seq,deleted_at')).toEqual([{ name: 'Ben', seq: 1, deleted_at: null }]);
});

test('a list with a mistake in it is refused as a whole', async ({ request }) => {
  const api = await makeAccount(request, newEmail('rows-wrong'));
  const start = await saveProfile(api, 'p');
  const good = task('good');
  const wrong: Record<string, unknown> = {
    'no data, but not said to be deleted': [good, { kind: 'task', id: 'a' }],
    'deleted, but with data': [good, { ...task('a'), deleted: true }],
    'unknown kind': [good, { ...task('a'), kind: 'note' }],
    'no id': [good, { kind: 'task', data: '{}' }],
    'empty id': [good, task('')],
    'id too long': [good, task('x'.repeat(201))],
    'the same item twice': [good, good],
    'data that is no JSON': [good, { kind: 'task', id: 'a', data: '{"title":' }],
    'empty data': [good, { kind: 'task', id: 'a', data: '' }],
    'not an item': [good, 7],
    'nothing': [],
    'not a list': good,
    'missing': null,
    'too many': Array.from({ length: 1001 }, (_, index) => task(`t${index}`)),
  };
  for (const [what, items] of Object.entries(wrong)) expect((await sendItems(api, 'p', start, items)).status, what).toBe(400);
  for (const bad of [{ p_profile_id: 'no spaces' }, { p_name: '' }, { p_name: 'x'.repeat(61) }, { p_color: 'red' }, { p_label_updated_at: null }]) {
    const label = { p_profile_id: 'q', p_name: 'Q', p_color: '#000000', p_label_updated_at: '2026-01-01', ...bad };
    expect((await call(api, 'save_sync_profile', label)).status, JSON.stringify(bad)).toBe(400);
  }
  expect(await readSince(api, 'p', 0)).toEqual([]);
  expect(await api.get('sync_profiles?select=profile_id,seq,size')).toEqual([{ profile_id: 'p', seq: 0, size: 0 }]);
});

test('an item and a profile have a largest size, and a full profile can still be emptied', async ({ request }) => {
  const api = await makeAccount(request, newEmail('rows-size'));
  const start = await saveProfile(api, 'p');
  const most = Array.from({ length: 1000 }, (_, index) => task(`t${index}`));
  const many = await saveItems(api, 'p', start, most);
  expect(many).toMatchObject({ status: 'saved', seq: 1000 });
  const big = (bytes: number) => ({ kind: 'task', id: 'big', data: `"${'ü'.repeat(bytes / 2 - 1)}"` });
  expect(await saveItems(api, 'p', many, [task('t0', 'Changed'), big(1_000_002)])).toEqual({ status: 'item-size', kind: 'task', id: 'big' });
  const withBig = await saveItems(api, 'p', many, [big(1_000_000)]);
  expect(withBig).toMatchObject({ status: 'saved', seq: 1001 });

  sql(`update public.sync_profiles set size = 20000000 - 103 where user_id = '${api.userId}'`); // room for one marker with a 3-letter id
  const changed = { kind: 'task', id: 'big', data: `"${'u'.repeat(999_998)}"` };
  expect(await saveItems(api, 'p', withBig, [{ kind: 'task', id: 'new', data: '1' }])).toEqual({ status: 'full' });
  const same = await saveItems(api, 'p', withBig, [changed]);
  expect(same.status, 'changed, but no larger').toBe('saved');
  const marked = await saveItems(api, 'p', same, [gone('abc')]);
  expect(marked.status, 'exactly full').toBe('saved');
  expect(await saveItems(api, 'p', marked, [gone('abd')])).toEqual({ status: 'full' });
  const shorter = await saveItems(api, 'p', marked, [gone('big')]);
  expect(shorter.status).toBe('saved');
  expect((await saveItems(api, 'p', shorter, [task('new')])).status).toBe('saved');
});

test('the newest name of a profile wins, and a clock that is ahead does not win forever', async ({ request }) => {
  const api = await makeAccount(request, newEmail('rows-label'));
  await saveProfile(api, 'p', { name: 'Work', at: '2026-05-01T00:00:00Z' });
  expect(await saveProfile(api, 'p', { name: 'Older', at: '2026-04-01T00:00:00Z' })).toMatchObject({ name: 'Work' });
  expect(await saveProfile(api, 'p', { name: 'Newer', at: '2026-06-01T00:00:00Z' })).toMatchObject({ name: 'Newer' });
  expect(await saveProfile(api, 'p', { name: 'Same time', at: '2026-06-01T00:00:00Z' }), 'the first of two stays, or a repeated call would change it back').toMatchObject({ name: 'Newer' });
  expect(await saveProfile(api, 'p', { name: 'Ahead', at: '2099-01-01T00:00:00Z' })).toMatchObject({ name: 'Ahead' });
  expect(await saveProfile(api, 'p', { name: 'After that', at: '2099-01-01T00:00:00Z' })).toMatchObject({ name: 'After that', seq: 0 });
});

test('a deleted profile stays deleted until someone brings it back on purpose', async ({ request }) => {
  const api = await makeAccount(request, newEmail('rows-delete'));
  const start = await saveProfile(api, 'p', { name: 'Private name' });
  const saved = await saveItems(api, 'p', start, [task('a'), task('b')]);
  expect((await call(api, 'delete_sync_profile', { p_profile_id: 'p' })).body).toBe('deleted');
  expect((await call(api, 'delete_sync_profile', { p_profile_id: 'p' })).body, 'again, after a lost answer').toBe('deleted');
  expect(await readSince(api, 'p', 0)).toEqual([]);
  expect(await api.get('sync_profiles?select=name,size,seq')).toEqual([{ name: 'Deleted', size: 0, seq: 3 }]);

  expect(await saveItems(api, 'p', saved, [task('a')]), 'a device that still has it').toEqual({ status: 'deleted' });
  expect(await saveProfile(api, 'p', { name: 'Renamed', at: new Date().toISOString() })).toEqual({ status: 'deleted' });

  const back = await saveProfile(api, 'p', { name: 'Kept', restore: true });
  expect(back).toMatchObject({ status: 'saved', name: 'Kept', seq: 3 });
  expect(back.generation).not.toBe(start.generation);
  expect(await saveProfile(api, 'p', { name: 'Kept', restore: true }), 'again, after a lost answer').toEqual(back);
  expect(await saveItems(api, 'p', { ...saved, seq: 3 }, [task('a')]), 'a device from before').toMatchObject({ status: 'behind', generation: back.generation });
  expect(await saveItems(api, 'p', back, [task('a')])).toMatchObject({ status: 'saved', seq: 4 });
});

test('a save and a delete of the same profile at once leave nothing behind', async ({ request }) => {
  const api = await makeAccount(request, newEmail('rows-delete-race'));
  for (let round = 0; round < 8; round++) {
    const profile = `p${round}`;
    const start = await saveProfile(api, profile);
    const [saved] = await Promise.all([
      saveItems(api, profile, start, Array.from({ length: 300 }, (_, index) => task(`t${index}`))),
      call(api, 'delete_sync_profile', { p_profile_id: profile }),
    ]);
    expect(['saved', 'deleted']).toContain(saved.status);
  }
  expect(sql(`select count(*) from public.sync_items where user_id = '${api.userId}'`)).toBe('0');
});

test('a profile that is deleted while another device first saves it stays deleted', async ({ request }) => {
  const api = await makeAccount(request, newEmail('rows-first-race'));
  const remove = (profile: string) => call(api, 'delete_sync_profile', { p_profile_id: profile });
  expect((await remove('unknown')).body, 'before the first save').toBe('deleted');
  expect(await saveProfile(api, 'unknown')).toEqual({ status: 'deleted' });
  for (let round = 0; round < 12; round++) {
    const profile = `p${round}`;
    const [, removed] = await Promise.all([saveProfile(api, profile), remove(profile)]);
    expect(removed.body).toBe('deleted');
    expect(await saveProfile(api, profile), profile).toEqual({ status: 'deleted' });
  }
});

test('deleting the user in Supabase deletes their rows too', async ({ request }) => {
  const [ada, ben] = [await makeAccount(request, newEmail('rows-gone')), await makeAccount(request, newEmail('rows-stays'))];
  for (const api of [ada, ben]) await saveItems(api, 'p', await saveProfile(api, 'p'), [task('a')]);
  sql(`delete from auth.users where id = '${ada.userId}'`);
  const left = (api: Rest) => sql(`select (select count(*) from public.sync_profiles where user_id = '${api.userId}'), (select count(*) from public.sync_items where user_id = '${api.userId}')`);
  expect(left(ada)).toBe('0|0');
  expect(left(ben)).toBe('1|1');
  expect((await call(ada, 'save_sync_profile', { p_profile_id: 'p', p_name: 'x', p_color: '#000000', p_label_updated_at: '2026-01-01' })).status, 'a session that is still open').toBe(409);
});

test('a save goes through on a server without Realtime, and on one where it fails', async ({ request }) => {
  const api = await makeAccount(request, newEmail('rows-no-signal'));
  const start = await saveProfile(api, 'p');
  const save = (seq: number) => `select public.save_sync_items('${api.userId}', 'p', '${start.generation}', ${seq}, '[{"kind":"task","id":"a","data":"{}"}]')->>'status';`;
  // All in one transaction that is undone, so the other tests keep their signals
  const answers = sql(`set local client_min_messages = error;
    select set_config('request.jwt.claims', '{"sub":"${api.userId}"}', true) is null;
    alter function realtime.send(jsonb, text, text, boolean) rename to send_away;
    ${save(0)}
    create function realtime.send(jsonb, text, text, boolean) returns void language plpgsql as $$ begin raise exception 'broken'; end $$;
    ${save(1)}
    select count(*) from realtime.messages where topic = 'sync:${api.userId}';
    rollback;`, 'supabase_admin');
  expect(answers.split('\n')).toEqual(['f', 'saved', 'saved', '1']); // the one signal is from making the profile
});

test('the other devices of an account hear about a change, and nobody else can listen', async ({ request }) => {
  const [ada, ben] = [await makeAccount(request, newEmail('rows-hear')), await makeAccount(request, newEmail('rows-listen'))];
  const clients = [ada, ben, ben].map((api) => createClient(SERVER, ANON_KEY, { accessToken: () => Promise.resolve(api.token) }));
  const heard: unknown[] = [];
  // Rules another app on the same server may have: they must not open the sync channels
  const others = ['drop policy if exists "others hear" on realtime.messages', 'drop policy if exists "others send" on realtime.messages'].join(';');
  sql(`${others}; create policy "others hear" on realtime.messages for select to authenticated using (true);
    create policy "others send" on realtime.messages for insert to authenticated with check (true);`, 'supabase_admin');
  /** Resolves with the channel's first answer, such as SUBSCRIBED or CHANNEL_ERROR */
  const join = (channel: RealtimeChannel) => new Promise<string>((resolve) => { channel.subscribe((status) => resolve(status)); });
  try {
    for (const client of clients) await client.realtime.setAuth();
    const own = clients[0].channel(`sync:${ada.userId}`, { config: { private: true, broadcast: { self: true } } });
    own.on('broadcast', { event: 'changed' }, (message) => heard.push(message.payload));
    own.subscribe();
    await expect.poll(() => own.state, { message: 'Realtime needs a moment after its start', timeout: 30_000 }).toBe('joined');
    expect(await join(clients[1].channel(`sync:${ada.userId}`, { config: { private: true } })), 'another account').toBe('CHANNEL_ERROR');
    const room = clients[1].channel('room', { config: { private: true, broadcast: { self: true } } });
    const inRoom: unknown[] = [];
    room.on('broadcast', { event: 'changed' }, (message) => inRoom.push(message.payload));
    expect(await join(room), 'the other app still works').toBe('SUBSCRIBED');
    for (const channel of [own, room]) await channel.send({ type: 'broadcast', event: 'changed', payload: { profile: 'made up', seq: 9 } });
    await expect.poll(() => inRoom.length, 'and can send').toBe(1);
    // A public channel asks no rules, but it is another channel, also with the same name
    const open = clients[2].channel(`sync:${ada.userId}`, { config: { broadcast: { self: true } } });
    const inOpen: unknown[] = [];
    open.on('broadcast', { event: 'changed' }, (message) => inOpen.push(message.payload));
    expect(await join(open)).toBe('SUBSCRIBED');
    await open.send({ type: 'broadcast', event: 'changed', payload: { profile: 'made up', seq: 9 } });
    await expect.poll(() => inOpen.length).toBe(1);

    const start = await saveProfile(ada, 'p');
    await expect.poll(() => heard.length).toBe(1);
    await saveItems(ada, 'p', start, [task('a'), task('b')]);
    await saveItems(ada, 'p', start, [task('a')]); // refused: no signal
    await saveProfile(ada, 'p', { name: 'Newer', at: '2026-06-01T00:00:00Z' });
    await call(ada, 'delete_sync_profile', { p_profile_id: 'p' });
    await expect.poll(() => heard.map((payload) => { const { profile, seq } = payload as { profile: string; seq: number }; return [profile, seq]; }))
      .toEqual([['p', 0], ['p', 2], ['p', 2], ['p', 3]]);
    expect(inOpen, 'only what it sent itself').toHaveLength(1);
  } finally {
    for (const client of clients) await client.removeAllChannels();
    sql(others, 'supabase_admin');
  }
});
