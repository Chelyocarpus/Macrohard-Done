import { readText } from '../support/files.ts';
import { firstLook, keepFirstLook, test, expect } from '../support/test.ts';
import { addTask, createProfile, openApp, openProfiles, row, switchProfile } from '../support/app.ts';
import { PASSWORD, accountEntry, authorize, checkAgain, expectSynced, goToGitHub, makeAccount, newEmail, openAccount, restAs, signUp } from '../support/account.ts';
import { savedChanges, savedData, savedProfiles, setPlan, sql } from '../support/db.ts';
import { call, readSince, saveItems, saveProfile, task } from '../support/rows.ts';

const NO_PLAN = 'Syncing needs a plan.';

test('without a plan nothing is uploaded; after one is added, "Check again" starts syncing', async ({ page }) => {
  const email = newEmail('no-plan');
  await openApp(page, '#/tasks');
  await addTask(page, 'Waiting for a plan');
  await signUp(page, email);
  const dialog = await openAccount(page, email);
  await expect(dialog).toContainText(NO_PLAN);
  await dialog.getByRole('button', { name: 'Check again' }).click();
  await expect(dialog).toContainText('No plan found yet.');
  expect(savedData(email)).toBe('');

  setPlan(email, '1 month');
  await dialog.getByRole('button', { name: 'Check again' }).click();
  await expect.poll(() => savedData(email)).toContain('Waiting for a plan');
  await expectSynced(page, email);
  await expect(dialog.getByRole('region', { name: 'Plan' })).toContainText('Sync plan');
});

test('a new account without a plan is told so on its first look, and where an ended plan ended', async ({ page }) => {
  const email = newEmail('first-look-none');
  await openApp(page, '#/tasks');
  await keepFirstLook(page);
  await signUp(page, email);
  const plan = firstLook(page).getByRole('region', { name: 'Plan' });
  await expect(plan).toContainText('The app is free to use without one.');
  await expect(firstLook(page)).toContainText(NO_PLAN);
  await firstLook(page).getByRole('button', { name: 'Got it' }).click();

  setPlan(email, '-1 minute');
  const dialog = await openAccount(page, email);
  await expect(dialog.getByRole('region', { name: 'Plan' })).toContainText('Sync plan ended');
});

test('reminders for a closed app are part of the plan', async ({ page, request }) => {
  const email = newEmail('push-plan');
  await openApp(page, '#/tasks');
  await signUp(page, email);
  await expect(accountEntry(page, email)).toContainText('Sync plan needed');
  const me = await restAs(request, email);
  const device = { p_endpoint: `https://fcm.googleapis.com/fcm/send/${crypto.randomUUID()}`, p_p256dh: 'A'.repeat(87), p_auth: 'B'.repeat(22) };
  expect((await me.send('POST', 'rpc/register_push_device', device)).body).toBe('no-plan');
  setPlan(email, '1 month');
  expect((await me.send('POST', 'rpc/register_push_device', device)).body).toBe('ok');
  setPlan(email, '-1 minute');
  expect((await me.send('POST', 'rpc/save_push_reminders', { p_profile_id: 'default', p_generation: crypto.randomUUID(), p_seq: 1, p_reminders: [] })).body).toBe('no-plan');
});

test('the plan is asked for after a GitHub sign-in too', async ({ page }) => {
  const email = newEmail('octo-plan');
  const login = email.split('@')[0];
  await openApp(page, '#/tasks');
  await goToGitHub(page);
  await authorize(page, { login, email });
  await expect(accountEntry(page, login)).toContainText('Sync plan needed');
  expect(savedData(email)).toBe('');
});

test('when the plan ends while you are signed in, nothing more is saved until it is renewed', async ({ page }) => {
  const email = newEmail('plan-ends');
  await openApp(page, '#/tasks');
  await signUp(page, email);
  await expect(accountEntry(page, email)).toContainText('Sync plan needed');
  setPlan(email, '1 month');
  await checkAgain(page, email);
  await expect.poll(() => savedChanges(email)).toBe('0');
  await expectSynced(page, email);

  setPlan(email, '-1 minute');
  await addTask(page, 'After the plan ended');
  await expect(accountEntry(page, email)).toContainText('Sync plan needed');
  await expect(row(page, 'After the plan ended')).toBeVisible();
  expect(savedChanges(email)).toBe('0');
  expect(savedData(email)).not.toContain('After the plan ended');

  setPlan(email, '1 month');
  await checkAgain(page, email);
  await expect.poll(() => savedData(email)).toContain('After the plan ended');
  expect(savedChanges(email)).toBe('1');
});

test('the server refuses people without a plan, whatever their app does', async ({ page, request }) => {
  const email = newEmail('own-requests');
  await openApp(page, '#/tasks');
  await signUp(page, email);
  await expect(accountEntry(page, email)).toContainText('Sync plan needed');
  const api = await restAs(request, email);

  expect((await call(api, 'save_sync_items', { p_profile_id: 'default', p_generation: crypto.randomUUID(), p_base: 0, p_items: [task('a')] })).body).toEqual({ status: 'no-plan' });
  expect((await api.send('POST', 'sync_items', { user_id: api.userId })).status).toBe(403);
  expect((await api.send('POST', 'sync_plans', { user_id: api.userId, current_period_end: '2099-01-01' })).status).toBe(403);
  setPlan(email, '-1 minute');
  expect((await api.send('PATCH', `sync_plans?user_id=eq.${api.userId}`, { current_period_end: '2099-01-01' })).status).toBe(403);
  expect(await api.get('rpc/has_sync_plan')).toBe(false);
});

test('an account whose plan ended can delete its own saved data, but not read or change it', async ({ page, request }) => {
  const email = newEmail('delete-own');
  await openApp(page, '#/tasks');
  await signUp(page, email);
  await expect(accountEntry(page, email)).toContainText('Sync plan needed');
  setPlan(email, '1 month');
  await checkAgain(page, email);
  await expect.poll(() => savedProfiles(email)).toBe('Personal');

  const api = await restAs(request, email);
  // An account may also hold a copy from a version of the app that saved whole profiles in `user_snapshots`
  const oldCopy = () => sql(`select version from public.user_snapshots where user_id = '${api.userId}'`);
  sql(`insert into public.user_snapshots (user_id, payload) values ('${api.userId}', '{}')`);
  setPlan(email, '-1 minute');
  sql(readText('supabase/schema.sql')); // an upgrade must not take this away
  expect(await api.get('sync_profiles?select=*')).toEqual([]);
  expect(await api.get('user_snapshots?select=payload')).toEqual([]);
  expect((await api.send('PATCH', `user_snapshots?user_id=eq.${api.userId}`, { profile_name: 'Changed' })).body).toEqual([]);
  // A delete that fails on purpose must not show the data in its error either: the ordinary delete does not see the row at all
  for (const columns of ['*', 'payload', 'payload::int', 'profile_name::date']) {
    expect(await api.send('DELETE', `user_snapshots?user_id=eq.${api.userId}&select=${columns}`)).toEqual({ status: 200, body: [] });
  }
  expect(oldCopy()).toBe('1');

  expect((await api.send('POST', 'rpc/delete_own_snapshots')).body, 'the profile in both kinds of tables').toBe(2);
  expect([oldCopy(), savedProfiles(email)]).toEqual(['', '']);
  expect((await api.send('POST', 'rpc/delete_own_snapshots')).body, 'a second time there is nothing left').toBe(0);
});

test('running schema.sql again keeps the plan rules', async ({ page, request }) => {
  const email = newEmail('upgrade');
  await openApp(page);
  await signUp(page, email);
  await expect(accountEntry(page, email)).toContainText('Sync plan needed');
  sql(readText('supabase/schema.sql'));
  const api = await restAs(request, email);
  expect((await api.send('POST', 'user_snapshots', { user_id: api.userId, payload: '{}', version: 1 })).status).toBe(403);
});

test('the rows of single items ask for a plan too, but deleting them never does', async ({ request }) => {
  const email = newEmail('rows-plan');
  const api = await makeAccount(request, email);
  const label = { p_profile_id: 'p', p_name: 'P', p_color: '#000000', p_label_updated_at: '2026-01-01' };
  expect((await call(api, 'save_sync_profile', label)).body, 'never had a plan').toEqual({ status: 'no-plan' });
  setPlan(email, '1 month');
  const saved = await saveItems(api, 'p', await saveProfile(api, 'p'), [task('a')]);
  await saveItems(api, 'q', await saveProfile(api, 'q'), [task('a')]);
  expect(saved.status).toBe('saved');

  setPlan(email, '-1 minute');
  sql(readText('supabase/schema.sql')); // an upgrade keeps the gate
  expect((await call(api, 'save_sync_profile', { ...label, p_restore: true })).body).toEqual({ status: 'no-plan' });
  expect(await saveItems(api, 'p', saved, [task('b')])).toEqual({ status: 'no-plan' });
  expect(await readSince(api, 'p', 0)).toEqual([]);
  expect(await api.get('sync_profiles?select=*')).toEqual([]);
  const left = () => sql(`select (select count(*) from public.sync_profiles where user_id = '${api.userId}'), (select count(*) from public.sync_items where user_id = '${api.userId}')`);
  expect(left()).toBe('2|2');
  const reminders = () => sql(`select string_agg(profile_id, ',' order by profile_id) from public.push_reminders where user_id = '${api.userId}'`);
  sql(`insert into public.push_reminders (user_id, profile_id, task_id, remind_at, title, body) select '${api.userId}', id, 'a', now() + interval '1 day', 'a', '' from unnest(array['p', 'q']) id`);

  expect((await call(api, 'delete_sync_profile', { p_profile_id: 'q' })).body).toBe('deleted');
  expect([left(), reminders()], 'its reminders go with it').toEqual(['2|1', 'p']);
  expect((await call(api, 'delete_own_snapshots', {})).body, 'the one that was not deleted yet').toBe(1);
  expect((await call(api, 'delete_own_snapshots', {})).body, 'a second time there is nothing left').toBe(0);
  expect([left(), reminders()], 'only the notes that they were deleted').toEqual(['2|0', '']);
  setPlan(email, '1 month');
  expect(await saveProfile(api, 'p'), 'a device that still has it').toEqual({ status: 'deleted' });

  for (const profile of ['r', 's', 't']) await saveItems(api, profile, await saveProfile(api, profile), [task('a')]);
  const counts = await Promise.all(Array.from({ length: 6 }, () => call(api, 'delete_own_snapshots', {})));
  expect(counts.map(({ body }) => Number(body)).reduce((sum, count) => sum + count, 0), 'each is counted once, also by calls at once').toBe(3);
  setPlan(email, '-1 minute');
  expect((await call(api, 'delete_sync_profile', { p_profile_id: 'never-saved' })).body, 'without a plan nothing new is stored').toBe('missing');
  expect(left()).toBe('5|0');
});

test('deleting everything stops in time when there is a lot, and goes on with the next call', async ({ request }) => {
  const email = newEmail('rows-much');
  const api = await makeAccount(request, email);
  setPlan(email, '1 month');
  for (const profile of ['a', 'b', 'c']) await saveItems(api, profile, await saveProfile(api, profile), [task('a')]);
  // Every profile takes 2 seconds to delete. All in one transaction that is undone, so the other tests stay fast
  const answers = sql(`set local client_min_messages = error;
    select set_config('request.jwt.claims', '{"sub":"${api.userId}"}', true) is null;
    create function public.slow() returns trigger language plpgsql as $$ begin perform pg_sleep(2); return old; end $$;
    create trigger slow before delete on public.sync_items for each row execute function public.slow();
    select public.delete_own_snapshots();
    select public.delete_own_snapshots();
    select public.delete_own_snapshots();
    rollback;`);
  expect(answers.split('\n')).toEqual(['f', '2', '1', '0']);
});

test('someone else\'s saved data cannot be deleted, with or without a plan', async ({ page, request }) => {
  const [ada, ben] = [newEmail('ada-plan'), newEmail('ben-plan')];
  await openApp(page, '#/tasks');
  await signUp(page, ada);
  await expect(accountEntry(page, ada)).toContainText('Sync plan needed');
  setPlan(ada, '1 month');
  await checkAgain(page, ada);
  await expect.poll(() => savedProfiles(ada)).toBe('Personal');
  const made = await request.post(`${process.env.E2E_SUPABASE_URL}/auth/v1/signup`, { headers: { apikey: process.env.E2E_SUPABASE_ANON_KEY ?? '' }, data: { email: ben, password: PASSWORD } });
  expect(made.ok()).toBe(true);
  const asBen = await restAs(request, ben);
  const adaId = sql(`select id from auth.users where email = '${ada}'`);
  for (const plan of ['-1 minute', '1 month']) {
    setPlan(ben, plan);
    expect((await asBen.send('DELETE', `sync_profiles?user_id=eq.${adaId}`)).status).toBe(403);
    expect((await asBen.send('POST', 'rpc/delete_own_snapshots')).body).toBe(0);
  }
  const signedOut = await request.post(`${process.env.E2E_SUPABASE_URL}/rest/v1/rpc/delete_own_snapshots`, { headers: { apikey: process.env.E2E_SUPABASE_ANON_KEY ?? '' } });
  expect(signedOut.status()).toBe(401);
  expect(savedProfiles(ada)).toBe('Personal');
});

test('a save refused because the plan ended shows the plan message', async ({ page }) => {
  const email = newEmail('plan-message');
  await openApp(page, '#/tasks');
  await signUp(page, email);
  await expect(accountEntry(page, email)).toContainText('Sync plan needed');
  setPlan(email, '1 month');
  await checkAgain(page, email);
  await expectSynced(page, email);

  setPlan(email, '-1 minute');
  await addTask(page, 'Refused');
  await expect(accountEntry(page, email)).toContainText('Sync plan needed');
  await expect(await openAccount(page, email)).toContainText(NO_PLAN);
});

test('a profile can be deleted in the account also after the plan ended', async ({ page }) => {
  const email = newEmail('delete-profile');
  await openApp(page, '#/tasks');
  await signUp(page, email);
  await expect(accountEntry(page, email)).toContainText('Sync plan needed');
  setPlan(email, '1 month');
  await checkAgain(page, email);
  await createProfile(page, 'Work');
  await switchProfile(page, 'Work');
  await addTask(page, 'In the other profile');
  await expect.poll(() => savedData(email)).toContain('In the other profile');
  await switchProfile(page, 'Personal');
  await expectSynced(page, email);
  expect(savedProfiles(email)).toBe('Personal,Work');

  setPlan(email, '-1 minute');
  const work = (await openProfiles(page)).getByRole('listitem').filter({ hasText: 'Work' });
  await work.getByRole('button', { name: 'Delete Work' }).click();
  await expect(work.getByRole('alertdialog')).toContainText('and from your account');
  await work.getByRole('button', { name: 'Delete profile' }).click();
  await expect(work).toBeHidden();
  expect(savedProfiles(email)).toBe('Personal');
  expect(savedData(email)).toBe('');
});
