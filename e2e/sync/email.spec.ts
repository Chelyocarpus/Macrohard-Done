import type { BrowserContext, Page } from '@playwright/test';
import { test, expect } from '../support/test.ts';
import { addTask, createProfile, details, goTo, openApp, openDetails, openProfiles, row, switchProfile } from '../support/app.ts';
import { accountEntry, expectSynced, makeAccount, newEmail, openAccount, openSignIn, restAs, signIn, signUp, syncNow } from '../support/account.ts';
import { accounts, savedChanges, savedData, savedProfiles, sessions, sql } from '../support/db.ts';
import { saveItems, saveProfile, task } from '../support/rows.ts';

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
  expect(savedChanges(email), 'only the new task was sent').toBe('2');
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

/** Two devices of one account that both hold the tasks */
async function twoDevices(page: Page, newDevice: () => Promise<BrowserContext>, name: string, titles: string[]) {
  const email = newEmail(name);
  await openApp(page, '#/tasks');
  for (const title of titles) await addTask(page, title);
  await signUp(page, email);
  await expectSynced(page, email);
  const second = await (await newDevice()).newPage();
  await openApp(second, '#/tasks');
  await signIn(second, email);
  await expectSynced(second, email);
  for (const title of titles) await expect(row(second, title)).toBeVisible();
  return { email, second };
}

test('two devices that both changed something keep both changes, without a question', async ({ page, context, newDevice }) => {
  const { email, second } = await twoDevices(page, newDevice, 'both-change', ['Shared', 'Finished with']);
  await context.setOffline(true);
  await addTask(page, 'Written offline');
  await row(page, 'Finished with').getByRole('button', { name: /^Complete task/ }).click();
  await addTask(second, 'Written meanwhile');
  await expect.poll(() => savedData(email)).toContain('Written meanwhile');
  await context.setOffline(false);
  await expect(row(page, 'Written meanwhile')).toBeVisible({ timeout: 20_000 });
  await expectSynced(page, email);
  await syncNow(second, email);
  await expect(row(second, 'Written offline')).toBeVisible();
  expect(savedData(email).split('\n').filter((line) => (JSON.parse(line) as { completed: boolean }).completed)).toHaveLength(1);
});

test('a task deleted without a connection, before the app was closed, is deleted on the other device too', async ({ page, newDevice }) => {
  const { email, second } = await twoDevices(page, newDevice, 'delete-later', ['Stays', 'Goes']);
  await page.route('**/rest/v1/**', (route) => route.abort());
  await openDetails(page, 'Goes');
  await details(page).getByRole('button', { name: 'Remove', exact: true }).click();
  await expect(row(page, 'Goes')).toBeHidden();
  await page.reload(); // from here on, what was synced last comes from the browser's database
  await expect(row(page, 'Stays')).toBeVisible();
  await page.unroute('**/rest/v1/**');
  await page.reload();
  await expect.poll(() => savedData(email)).not.toContain('Goes');
  expect(savedData(email)).toContain('Stays');
  await syncNow(second, email);
  await expect(row(second, 'Goes')).toBeHidden();
  await expect(row(second, 'Stays')).toBeVisible();
});

test('"Remove all data" empties this device only, and the data comes back with the next sync', async ({ page, newDevice }) => {
  const { email } = await twoDevices(page, newDevice, 'remove-all', ['Still in the account']);
  await goTo(page, 'Settings');
  await page.getByRole('button', { name: 'Remove all data…' }).click();
  await page.getByRole('button', { name: 'Remove everything' }).click();
  await expectSynced(page, email);
  await goTo(page, 'Tasks');
  await expect(row(page, 'Still in the account')).toBeVisible();
  await expectSynced(page, email);
  expect(savedData(email)).toContain('Still in the account');
});

for (const answer of ['Keep it', 'Delete here too']) {
  test(`a profile deleted on another device asks before anything happens: ${answer}`, async ({ page, newDevice }) => {
    const email = newEmail('deleted-elsewhere');
    await openApp(page, '#/tasks');
    await signUp(page, email);
    await expectSynced(page, email);
    await createProfile(page, 'Work');
    await switchProfile(page, 'Work');
    await addTask(page, 'Only in Work');
    await expect.poll(() => savedData(email)).toContain('Only in Work');
    await expectSynced(page, email);

    const second = await (await newDevice()).newPage();
    await openApp(second, '#/tasks');
    await signIn(second, email);
    await expectSynced(second, email);
    const work = (await openProfiles(second)).getByRole('listitem').filter({ hasText: 'Work' });
    await work.getByRole('button', { name: 'Delete Work' }).click();
    await work.getByRole('button', { name: 'Delete profile' }).click();
    await expect(work).toBeHidden();
    expect([savedProfiles(email), savedData(email)]).toEqual(['Personal', '']);

    await addTask(page, 'Written after that');
    await expect(accountEntry(page, email)).toContainText('Profile deleted elsewhere');
    expect(savedData(email)).toBe('');
    const dialog = await openAccount(page, email);
    await expect(dialog.getByRole('alert')).toContainText('The profile “Work” was deleted on another device.');
    await dialog.getByRole('button', { name: answer }).click();
    if (answer === 'Keep it') {
      await expect(dialog.getByRole('status')).toContainText('Up to date');
      expect(savedProfiles(email)).toBe('Personal,Work');
      expect(savedData(email)).toContain('Only in Work');
      expect(savedData(email)).toContain('Written after that');
    } else {
      await expect(page.getByRole('button', { name: /Personal/ }).first()).toBeVisible();
      await expect(row(page, 'Only in Work')).toBeHidden();
      await expectSynced(page, email);
      expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain('Only in Work');
      expect([savedProfiles(email), savedData(email)]).toEqual(['Personal', '']);
    }
  });
}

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

for (const { button, stays, goes } of [
  { button: 'Combine both', stays: ['In the account', 'On this device'], goes: [] },
  { button: 'Keep only the account\'s', stays: ['In the account'], goes: ['On this device'] },
  { button: 'Keep only this device\'s', stays: ['On this device'], goes: ['In the account'] },
]) {
  test(`data that never met is not merged without asking: ${button}`, async ({ page, newDevice }) => {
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
    await expect(dialog.getByRole('alert')).toContainText('This device: 1 task, 0 lists. Your account: 1 task, 0 lists.');
    await dialog.getByRole('button', { name: button }).click();
    await expect(dialog.getByRole('status')).toContainText('Up to date');
    await dialog.getByRole('button', { name: 'Close sign in' }).click();

    await goTo(page, 'Tasks');
    for (const title of stays) {
      await expect(row(page, title)).toBeVisible();
      expect(savedData(email)).toContain(title);
    }
    for (const title of goes) {
      await expect(row(page, title)).toBeHidden();
      expect(savedData(email)).not.toContain(title);
    }
  });
}

test('a tab that missed a change of account asks first, and sends nothing of the one before to the other', async ({ page, request }) => {
  const [ada, ben] = [newEmail('was-here'), newEmail('is-here')];
  const other = await makeAccount(request, ben);
  await saveItems(other, 'default', await saveProfile(other, 'default'), [task('b', 'Only for Ben')]);
  await openApp(page, '#/tasks');
  await addTask(page, 'Only for Ada');
  await signUp(page, ada);
  await expectSynced(page, ada);
  // As after a sign-in in another tab while this one was asleep
  const swapped = await page.evaluate((session) => {
    const key = Object.keys(localStorage).find((name) => /^sb-.*-auth-token$/.test(name));
    if (key) localStorage.setItem(key, JSON.stringify(session));
    return key !== undefined;
  }, other.session);
  expect(swapped).toBe(true);
  // A save before the tab notices
  await addTask(page, 'Also only for Ada');
  await expect(accountEntry(page, ada)).toContainText('Not synced', { timeout: 15_000 });
  expect(savedData(ben)).not.toContain('Ada');
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange', { bubbles: true }))); // the person comes back to it
  await expect(accountEntry(page, ben)).toContainText('Choose which data to keep');
  expect(savedData(ben)).toContain('Only for Ben');
  expect(savedData(ben)).not.toContain('Ada');
  expect(savedData(ada)).not.toContain('Ben');
});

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
  await expectSynced(other, ben);

  const adaId = sql(`select id from auth.users where email = '${ada}'`);
  const asBen = await restAs(request, ben);
  expect(await asBen.get('sync_profiles?select=user_id')).toEqual([{ user_id: asBen.userId }]);
  expect(await asBen.get('sync_items?select=data')).toEqual([]);
  for (const table of ['sync_profiles', 'sync_items']) {
    expect((await asBen.send('PATCH', `${table}?user_id=eq.${adaId}`, { profile_id: 'taken' })).status).toBe(403);
    expect((await asBen.send('DELETE', `${table}?user_id=eq.${adaId}`)).status).toBe(403);
    expect((await asBen.send('POST', table, { user_id: adaId, profile_id: 'extra' })).status).toBe(403);
  }
  const signedOut = await request.get(`${process.env.E2E_SUPABASE_URL}/rest/v1/sync_items`, { headers: { apikey: process.env.E2E_SUPABASE_ANON_KEY ?? '' } });
  expect(signedOut.status()).toBe(401);
  expect(savedData(ada)).toContain('Ada only');
  expect(savedProfiles(ada)).toBe('Personal');
});

test('deleting the user in Supabase deletes their saved data too', async ({ page }) => {
  const email = newEmail('deleted');
  await openApp(page, '#/tasks');
  await addTask(page, 'Gone with the account');
  await signUp(page, email);
  await expect.poll(() => savedChanges(email)).toBe('1');
  const id = sql(`select id from auth.users where email = '${email}'`);
  sql(`delete from auth.users where id = '${id}'`);
  expect(accounts(email)).toBe(0);
  expect(sql(`select (select count(*) from public.sync_profiles where user_id = '${id}') + (select count(*) from public.sync_items where user_id = '${id}')`)).toBe('0');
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
    await expect.poll(() => savedProfiles(email)).toBe('Personal');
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
  await page.route('**/rest/v1/rpc/save_sync_profile', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 3_000));
    await route.continue().catch(() => { /* the test ended first */ });
  });
  await openApp(page);
  await signUp(page, email);
  await expect(accountEntry(page, email)).toBeVisible();
  await expect(accountEntry(page, email)).toContainText('Syncing');
  expect(savedProfiles(email)).toBe('');
  await expectSynced(page, email);
  expect(savedProfiles(email)).toBe('Personal');
});

test('an upload whose answer is lost, then a reload: the same data on both sides is not a question', async ({ page }) => {
  const email = newEmail('lost-answer');
  await openApp(page, '#/tasks');
  await addTask(page, 'Saved, but never confirmed');
  // The server gets the upload and saves it; the app never hears back
  await page.route('**/rest/v1/rpc/save_sync_items', async (route) => {
    await route.fetch();
    await route.abort();
  });
  await signUp(page, email);
  await expect(accountEntry(page, email)).toContainText('Last upload not confirmed');
  expect(savedData(email)).toContain('Saved, but never confirmed');

  await page.unroute('**/rest/v1/rpc/save_sync_items');
  await page.reload();
  await expectSynced(page, email);
  expect(savedChanges(email)).toBe('1');
  await addTask(page, 'After the reload');
  await expect.poll(() => savedData(email)).toContain('After the reload');
  expect(savedChanges(email)).toBe('2');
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
