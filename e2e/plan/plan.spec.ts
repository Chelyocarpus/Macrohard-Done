import { readText } from '../support/files.ts';
import { test, expect } from '../support/test.ts';
import { addTask, openApp, row } from '../support/app.ts';
import { accountEntry, authorize, expectSynced, goToGitHub, newEmail, openAccount, restAs, signUp } from '../support/account.ts';
import { savedData, savedVersion, setPlan, sql } from '../support/db.ts';

const NO_PLAN = 'Syncing needs a monthly plan.';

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
  await expect(dialog).toBeHidden();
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
  await (await openAccount(page, email)).getByRole('button', { name: 'Check again' }).click();
  await expect.poll(() => savedVersion(email)).toBe('1');
  await expectSynced(page, email);

  setPlan(email, '-1 minute');
  await addTask(page, 'After the plan ended');
  await expect(accountEntry(page, email)).toContainText(/Last upload not confirmed|Sync plan needed/); // the first until #113 is fixed
  await expect(row(page, 'After the plan ended')).toBeVisible();
  expect(savedVersion(email)).toBe('1');
  expect(savedData(email)).not.toContain('After the plan ended');

  setPlan(email, '1 month');
  await (await openAccount(page, email)).getByRole('button', { name: /^(Sync now|Check again)$/ }).click();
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

test('an account whose plan ended can still delete its own saved data', async ({ page, request }) => {
  test.fail(true, 'https://github.com/Chelyocarpus/Macrohard-Done/issues/114');
  const email = newEmail('delete-own');
  await openApp(page, '#/tasks');
  await signUp(page, email);
  await expect(accountEntry(page, email)).toContainText('Sync plan needed');
  setPlan(email, '1 month');
  await (await openAccount(page, email)).getByRole('button', { name: 'Check again' }).click();
  await expect.poll(() => savedVersion(email)).toBe('1');

  setPlan(email, '-1 minute');
  const api = await restAs(request, email);
  await api.send('DELETE', `user_snapshots?user_id=eq.${api.userId}`);
  expect(savedVersion(email)).toBe('');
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

test('a save refused because the plan ended shows the plan message', async ({ page }) => {
  test.fail(true, 'https://github.com/Chelyocarpus/Macrohard-Done/issues/113');
  const email = newEmail('plan-message');
  await openApp(page, '#/tasks');
  await signUp(page, email);
  await expect(accountEntry(page, email)).toContainText('Sync plan needed');
  setPlan(email, '1 month');
  await (await openAccount(page, email)).getByRole('button', { name: 'Check again' }).click();
  await expect.poll(() => savedVersion(email)).toBe('1');
  await expectSynced(page, email);

  setPlan(email, '-1 minute');
  await addTask(page, 'Refused');
  await expect(accountEntry(page, email)).not.toContainText(/Up to date|Syncing/);
  await expect(accountEntry(page, email)).toContainText('Sync plan needed', { timeout: 1_000 });
});
