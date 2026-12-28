import { test, expect } from '../support/test.ts';
import { addTask, createProfile, goTo, openApp, openProfiles, row } from '../support/app.ts';
import { accountEntry, expectSynced, newEmail, openAccount, openSignIn, restAs, signIn, signUp, syncNow } from '../support/account.ts';
import { accounts, savedData, savedVersion, sessions, sql } from '../support/db.ts';

test('a new account uploads this device\'s tasks, and a second device gets them and sends changes back', async ({ page, newDevice }) => {
  const email = newEmail('two-devices');
  await openApp(page, '#/tasks');
  await addTask(page, 'Written before signing in');
  await signUp(page, email);
  await expect(page.getByRole('dialog')).toBeHidden();
  await expect.poll(() => savedData(email)).toContain('Written before signing in');
  await expectSynced(page, email);

  const second = await (await newDevice()).newPage();
  await openApp(second, '#/tasks');
  await signIn(second, email);
  await expect(row(second, 'Written before signing in')).toBeVisible();

  // An edit uploads by itself a few seconds later
  await addTask(second, 'From the second device');
  await expect.poll(() => savedData(email)).toContain('From the second device');
  expect(savedVersion(email)).toBe('2');
  await syncNow(page, email);
  await expect(row(page, 'From the second device')).toBeVisible();
});

test('a reload keeps you signed in and in sync', async ({ page }) => {
  const email = newEmail('reload');
  await openApp(page, '#/tasks');
  await signUp(page, email);
  await expectSynced(page, email);
  await page.reload();
  await expectSynced(page, email);
  expect(sessions(email)).toBe(1);
});

test('a task written offline uploads by itself when the connection is back', async ({ page, context }) => {
  const email = newEmail('offline');
  await openApp(page, '#/tasks');
  await signUp(page, email);
  await expectSynced(page, email);
  await context.setOffline(true);
  await addTask(page, 'Written on a plane');
  await page.waitForTimeout(4_000); // the upload after the edit has been tried
  expect(savedData(email)).not.toContain('Written on a plane');
  await context.setOffline(false);
  // At most one check every 15 seconds, but before the ordinary retry after 30
  await expect.poll(() => savedData(email), { timeout: 20_000 }).toContain('Written on a plane');
});

test('a wrong password signs nobody in and says so', async ({ page }) => {
  const email = newEmail('wrong-password');
  await openApp(page);
  await signUp(page, email);
  await expectSynced(page, email);
  await (await openAccount(page, email)).getByRole('button', { name: 'Sign out', exact: true }).click();

  await signIn(page, email, 'not-the-password');
  await expect(page.getByRole('dialog', { name: 'Sign in' }).getByRole('alert')).toBeVisible();
  await expect(accountEntry(page, 'Sign in')).toBeVisible();
  await expect.poll(() => sessions(email)).toBe(0); // the server hears about the sign-out a moment later
});

for (const { keep, button, stays, goes } of [
  { keep: 'the account copy', button: 'Keep the account copy', stays: 'In the account', goes: 'On this device' },
  { keep: 'this device\'s data', button: 'Keep this device\'s data', stays: 'On this device', goes: 'In the account' },
]) {
  test(`different data on both sides is never merged without asking: keep ${keep}`, async ({ page, newDevice }) => {
    const email = newEmail('conflict');
    const first = await (await newDevice()).newPage();
    await openApp(first, '#/tasks');
    await addTask(first, 'In the account');
    await signUp(first, email);
    await expect.poll(() => savedData(email)).toContain('In the account');

    await openApp(page, '#/tasks');
    await addTask(page, 'On this device');
    await signIn(page, email);
    await expect(accountEntry(page, email)).toContainText('Choose which data to keep');
    expect(savedData(email), 'nothing is uploaded before the answer').not.toContain('On this device');
    const dialog = await openAccount(page, email);
    await dialog.getByRole('button', { name: button }).click();
    await expect(dialog.getByRole('status')).toContainText('Up to date');
    await dialog.getByRole('button', { name: 'Close sign in' }).click();

    await goTo(page, 'Tasks');
    await expect(row(page, stays)).toBeVisible();
    await expect(row(page, goes)).toBeHidden();
    await expect.poll(() => savedData(email)).toContain(stays);
    expect(savedData(email)).not.toContain(goes);
  });
}

test('signing out ends this device only and keeps its tasks; "all devices" ends every session', async ({ page, newDevice }) => {
  const email = newEmail('sign-out');
  await openApp(page, '#/tasks');
  await addTask(page, 'Still here');
  await signUp(page, email);
  await expectSynced(page, email);
  const second = await (await newDevice()).newPage();
  await openApp(second, '#/tasks');
  await signIn(second, email);
  await expectSynced(second, email);
  expect(sessions(email)).toBe(2);

  await (await openAccount(page, email)).getByRole('button', { name: 'Sign out', exact: true }).click();
  await expect(accountEntry(page, 'Sign in')).toBeVisible();
  await expect(row(page, 'Still here')).toBeVisible();
  // This device is signed out at once; the server is told right after (so that being offline can't stop it)
  await expect.poll(() => sessions(email)).toBe(1);

  await signIn(page, email);
  await expectSynced(page, email);
  const dialog = await openAccount(second, email);
  await dialog.getByRole('button', { name: 'Sign out of all devices…' }).click();
  await dialog.getByRole('button', { name: 'Sign out everywhere' }).click();
  await expect(accountEntry(second, 'Sign in')).toBeVisible();
  expect(sessions(email)).toBe(0);
});

test('an account cannot read, change or add rows of another account, and neither can someone signed out', async ({ page, newDevice, request }) => {
  const [ada, ben] = [newEmail('ada'), newEmail('ben')];
  await openApp(page, '#/tasks');
  await addTask(page, 'Ada only');
  await signUp(page, ada);
  await expect.poll(() => savedData(ada)).toContain('Ada only');
  const other = await (await newDevice()).newPage();
  await openApp(other, '#/tasks');
  await signUp(other, ben);
  await expect.poll(() => savedVersion(ben)).toBe('1');

  const adaId = sql(`select id from auth.users where email = '${ada}'`);
  const asBen = await restAs(request, ben);
  expect(await asBen.get('user_snapshots?select=user_id')).toEqual([{ user_id: asBen.userId }]);
  expect((await asBen.send('PATCH', `user_snapshots?user_id=eq.${adaId}`, { profile_name: 'Taken' })).body).toEqual([]);
  expect((await asBen.send('DELETE', `user_snapshots?user_id=eq.${adaId}`)).body).toEqual([]);
  expect((await asBen.send('POST', 'user_snapshots', { user_id: adaId, profile_id: 'extra', payload: '{}', version: 1 })).status).toBe(403);
  const signedOut = await request.get(`${process.env.E2E_SUPABASE_URL}/rest/v1/user_snapshots`, { headers: { apikey: process.env.E2E_SUPABASE_ANON_KEY ?? '' } });
  expect(signedOut.status()).toBe(401);
  expect(savedData(ada)).toContain('Ada only');
  expect(sql(`select count(*), min(profile_name) from public.user_snapshots where user_id = '${adaId}'`)).toBe('1|Personal');
});

test('deleting the user in Supabase deletes their saved data too', async ({ page }) => {
  const email = newEmail('deleted');
  await openApp(page, '#/tasks');
  await signUp(page, email);
  await expect.poll(() => savedVersion(email)).toBe('1');
  const id = sql(`select id from auth.users where email = '${email}'`);
  sql(`delete from auth.users where id = '${id}'`);
  expect(accounts(email)).toBe(0);
  expect(sql(`select count(*) from public.user_snapshots where user_id = '${id}'`)).toBe('0');
});

test.describe('a copy of the app with no server built in', () => {
  test.use({ baseURL: 'http://localhost:4183/' });

  test('takes a server in Settings, and signs in and syncs with it', async ({ page }) => {
    const email = newEmail('own-server');
    await openApp(page, '#/settings');
    const account = page.getByRole('region', { name: 'Account' });
    await account.getByRole('textbox', { name: 'Project address' }).fill(process.env.E2E_SUPABASE_URL ?? '');
    await account.getByRole('textbox', { name: 'Public anon key' }).fill(process.env.E2E_SUPABASE_ANON_KEY ?? '');
    await account.getByRole('button', { name: 'Connect' }).click();
    await expect(account.getByText(`Server: ${process.env.E2E_SUPABASE_URL}`)).toBeVisible();
    const dialog = await openSignIn(page);
    await expect(dialog.getByRole('button', { name: 'Continue with GitHub' })).toBeHidden();
    await dialog.getByRole('button', { name: 'Close sign in' }).click();
    await signUp(page, email);
    await expect.poll(() => savedVersion(email)).toBe('1');
    await expectSynced(page, email);
  });
});

test('"Sign in" opens the sign-in form after an account was made on this page', async ({ page }) => {
  const email = newEmail('form');
  await openApp(page);
  await signUp(page, email);
  await expectSynced(page, email);
  await (await openAccount(page, email)).getByRole('button', { name: 'Sign out', exact: true }).click();
  await accountEntry(page, 'Sign in').click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await expect(page.getByRole('dialog').getByRole('heading', { level: 2 })).toHaveText('Sign in');
});

test('"Up to date" waits for the first upload', async ({ page }) => {
  const email = newEmail('early');
  await page.route('**/rest/v1/user_snapshots**', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 3_000));
    await route.continue().catch(() => { /* the test ended first */ });
  });
  await openApp(page);
  await signUp(page, email);
  await expect(accountEntry(page, email)).toBeVisible();
  await expect(accountEntry(page, email)).toContainText('Syncing');
  expect(savedData(email)).toBe('');
  await expectSynced(page, email);
  expect(savedData(email)).not.toBe('');
});

test('an upload whose answer is lost, then a reload: the same data on both sides is not a question', async ({ page }) => {
  const email = newEmail('lost-answer');
  await openApp(page, '#/tasks');
  await addTask(page, 'Saved, but never confirmed');
  // The server gets the upload and saves it; the app never hears back
  await page.route('**/rest/v1/user_snapshots*', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    await route.fetch();
    await route.abort();
  });
  await signUp(page, email);
  await expect(accountEntry(page, email)).toContainText('Last upload not confirmed');
  expect(savedData(email)).toContain('Saved, but never confirmed');

  await page.unroute('**/rest/v1/user_snapshots*');
  await page.reload();
  await expectSynced(page, email);
  expect(savedVersion(email)).toBe('1');
  await addTask(page, 'After the reload');
  await expect.poll(() => savedData(email)).toContain('After the reload');
  expect(savedVersion(email)).toBe('2');
});

test('a profile that was never uploaded can be deleted while signed in, on a server without plans', async ({ page }) => {
  const email = newEmail('unused-profile');
  await openApp(page, '#/tasks');
  await signUp(page, email);
  await expectSynced(page, email);
  await createProfile(page, 'Unused');
  const unused = (await openProfiles(page)).getByRole('listitem').filter({ hasText: 'Unused' });
  await unused.getByRole('button', { name: 'Delete Unused' }).click();
  await unused.getByRole('button', { name: 'Delete profile' }).click();
  await expect(unused).toBeHidden();
});
