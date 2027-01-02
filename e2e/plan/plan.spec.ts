import { readText } from '../support/files.ts';
import { firstLook, keepFirstLook, test, expect } from '../support/test.ts';
import { addTask, createProfile, openApp, openProfiles, row, switchProfile } from '../support/app.ts';
import { PASSWORD, accountEntry, authorize, checkAgain, expectSynced, goToGitHub, newEmail, openAccount, restAs, signUp } from '../support/account.ts';
import { savedData, savedVersion, setPlan, sql } from '../support/db.ts';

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
  expect((await me.send('POST', 'rpc/save_push_reminders', { p_profile_id: 'default', p_version: 1, p_reminders: [] })).body).toBe('no-plan');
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
  await expect.poll(() => savedVersion(email)).toBe('1');
  await expectSynced(page, email);

  setPlan(email, '-1 minute');
  await addTask(page, 'After the plan ended');
  await expect(accountEntry(page, email)).toContainText('Sync plan needed');
  await expect(row(page, 'After the plan ended')).toBeVisible();
  expect(savedVersion(email)).toBe('1');
  expect(savedData(email)).not.toContain('After the plan ended');

  setPlan(email, '1 month');
  await checkAgain(page, email);
  await expect.poll(() => savedData(email)).toContain('After the plan ended');
  expect(savedVersion(email)).toBe('2');
});

test('the server refuses people without a plan, whatever their app does', async ({ page, request }) => {
  const email = newEmail('own-requests');
  await openApp(page, '#/tasks');
  await signUp(page, email);
  await expect(accountEntry(page, email)).toContainText('Sync plan needed');
  const api = await restAs(request, email);

  expect((await api.send('POST', 'user_snapshots', { user_id: api.userId, payload: '{}', version: 1 })).status).toBe(403);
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
  await expect.poll(() => savedVersion(email)).toBe('1');

  setPlan(email, '-1 minute');
  const api = await restAs(request, email);
  sql(readText('supabase/schema.sql')); // an upgrade must not take this away
  expect(await api.get('user_snapshots?select=payload')).toEqual([]);
  expect((await api.send('PATCH', `user_snapshots?user_id=eq.${api.userId}`, { profile_name: 'Changed' })).body).toEqual([]);
  expect(savedVersion(email)).toBe('1');
  // A delete that fails on purpose must not show the data in its error either: the ordinary delete does not see the row at all
  for (const columns of ['*', 'payload', 'payload::int', 'profile_name::date']) {
    expect(await api.send('DELETE', `user_snapshots?user_id=eq.${api.userId}&select=${columns}`)).toEqual({ status: 200, body: [] });
  }
  expect(savedVersion(email)).toBe('1');

  expect((await api.send('POST', 'rpc/delete_own_snapshots')).body).toBe(1);
  expect(savedVersion(email)).toBe('');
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

test('someone else\'s saved data cannot be deleted, with or without a plan', async ({ page, request }) => {
  const [ada, ben] = [newEmail('ada-plan'), newEmail('ben-plan')];
  await openApp(page, '#/tasks');
  await signUp(page, ada);
  await expect(accountEntry(page, ada)).toContainText('Sync plan needed');
  setPlan(ada, '1 month');
  await checkAgain(page, ada);
  await expect.poll(() => savedVersion(ada)).toBe('1');
  const made = await request.post(`${process.env.E2E_SUPABASE_URL}/auth/v1/signup`, { headers: { apikey: process.env.E2E_SUPABASE_ANON_KEY ?? '' }, data: { email: ben, password: PASSWORD } });
  expect(made.ok()).toBe(true);
  const asBen = await restAs(request, ben);
  const adaId = sql(`select id from auth.users where email = '${ada}'`);
  for (const plan of ['-1 minute', '1 month']) {
    setPlan(ben, plan);
    expect((await asBen.send('DELETE', `user_snapshots?user_id=eq.${adaId}`)).body).toEqual([]);
    expect((await asBen.send('POST', 'rpc/delete_own_snapshots')).body).toBe(0);
  }
  const signedOut = await request.post(`${process.env.E2E_SUPABASE_URL}/rest/v1/rpc/delete_own_snapshots`, { headers: { apikey: process.env.E2E_SUPABASE_ANON_KEY ?? '' } });
  expect(signedOut.status()).toBe(401);
  expect(savedVersion(ada)).toBe('1');
});

test('a save refused because the plan ended shows the plan message', async ({ page }) => {
  const email = newEmail('plan-message');
  await openApp(page, '#/tasks');
  await signUp(page, email);
  await expect(accountEntry(page, email)).toContainText('Sync plan needed');
  setPlan(email, '1 month');
  await checkAgain(page, email);
  await expect.poll(() => savedVersion(email)).toBe('1');
  await expectSynced(page, email);

  setPlan(email, '-1 minute');
  await addTask(page, 'Refused');
  await expect(accountEntry(page, email)).toContainText('Sync plan needed');
  await expect(await openAccount(page, email)).toContainText(NO_PLAN);
});

test('a profile deleted right after the plan ended is not called deleted while its copy is still on the server', async ({ page }) => {
  const email = newEmail('delete-profile');
  const copies = () => sql(`select string_agg(profile_name, ',' order by profile_name) from public.user_snapshots where user_id = (select id from auth.users where email = '${email}')`);
  await openApp(page, '#/tasks');
  await signUp(page, email);
  await expect(accountEntry(page, email)).toContainText('Sync plan needed');
  setPlan(email, '1 month');
  await checkAgain(page, email);
  await expect.poll(copies).toBe('Personal');
  for (const name of ['Garden', 'Work']) {
    await createProfile(page, name);
    await switchProfile(page, name);
    await expect.poll(copies).toContain(name);
    await expectSynced(page, email);
    await switchProfile(page, 'Personal');
    await expectSynced(page, email);
  }

  const dialog = await openProfiles(page);
  const work = dialog.getByRole('listitem').filter({ hasText: 'Work' });
  const garden = dialog.getByRole('listitem').filter({ hasText: 'Garden' });
  await garden.getByRole('button', { name: 'Delete Garden' }).click();
  await garden.getByRole('button', { name: 'Delete profile' }).click();
  await expect(garden).toBeHidden();
  expect(copies(), 'with a plan the copy goes too').toBe('Personal,Work');

  setPlan(email, '-1 minute');
  await work.getByRole('button', { name: 'Delete Work' }).click();
  await expect(work.getByRole('alertdialog')).toContainText('and from your account');
  await work.getByRole('button', { name: 'Delete profile' }).click();
  await expect(work.getByRole('alert')).toContainText('your account has no sync plan now');
  expect(copies()).toBe('Personal,Work');

  await work.getByRole('button', { name: 'Delete Work' }).click();
  await expect(work.getByRole('alertdialog')).toContainText('a copy kept in your account is not removed');
});
