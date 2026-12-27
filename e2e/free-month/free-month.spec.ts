import { readText } from '../support/files.ts';
import { test, expect } from '../support/test.ts';
import { addTask, openApp } from '../support/app.ts';
import { PASSWORD, accountEntry, authorize, expectSynced, goToGitHub, newEmail, openAccount, restAs, signUp } from '../support/account.ts';
import { savedData, savedVersion, setPlan, sql } from '../support/db.ts';
import type { APIRequestContext } from '@playwright/test';

// One after another: two of these tests change the rules of the whole database for a moment
test.describe.configure({ mode: 'default' });

const FILE = 'supabase/optional/free-first-month.sql';
const planOf = (email: string, what: string): string => sql(`select ${what} from public.sync_plans where user_id = (select id from auth.users where email = '${email}')`);
/** "t" when the plan ends a month from now, give or take a minute */
const oneMonth = (email: string): string => planOf(email, `abs(extract(epoch from current_period_end - (now() + interval '1 month'))) < 60`);
const signUpByRequest = (request: APIRequestContext, email: string) =>
  request.post(`${process.env.E2E_SUPABASE_URL}/auth/v1/signup`, { headers: { apikey: process.env.E2E_SUPABASE_ANON_KEY ?? '' }, data: { email, password: PASSWORD } });

test('a new account syncs at once for a month, then needs a plan; signing in again gives no second month', async ({ page }) => {
  const email = newEmail('free');
  await openApp(page, '#/tasks');
  await addTask(page, 'In the free month');
  await signUp(page, email);
  await expectSynced(page, email);
  expect(savedData(email)).toContain('In the free month');
  expect(oneMonth(email)).toBe('t');

  setPlan(email, '-1 minute');
  const ended = planOf(email, 'current_period_end');
  await addTask(page, 'After the free month');
  await expect(accountEntry(page, email)).toContainText('Sync plan needed');
  await (await openAccount(page, email)).getByRole('button', { name: 'Sign out', exact: true }).click();
  await page.getByRole('navigation', { name: 'Lists and tags' }).getByRole('button', { name: 'Sign in' }).click();
  const dialog = page.getByRole('dialog', { name: 'Sign in' });
  await dialog.getByLabel('Email', { exact: true }).fill(email);
  await dialog.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await dialog.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(accountEntry(page, email)).toContainText('Sync plan needed');
  expect(planOf(email, 'current_period_end')).toBe(ended);
  expect(savedVersion(email)).toBe('1');
});

test('an account made through GitHub gets the month too', async ({ page }) => {
  const email = newEmail('free-octo');
  const login = email.split('@')[0];
  await openApp(page, '#/tasks');
  await goToGitHub(page);
  await authorize(page, { login, email });
  await expectSynced(page, login);
  expect(oneMonth(email)).toBe('t');
});

test('the statement for adding or extending adds a month, starts a new one after the end, and never shortens a plan', async ({ request }) => {
  const email = newEmail('extend');
  expect((await signUpByRequest(request, email)).ok()).toBe(true);
  const id = sql(`select id from auth.users where email = '${email}'`);
  // The statement hosted-plan.sql gives, taken from the file
  const given = readText('supabase/optional/hosted-plan.sql').match(/--\s+(insert into public\.sync_plans[\s\S]*?interval '1 month';)/)?.[1].replace(/\r?\n--/g, '\n') ?? '';
  const extend = () => sql(given.replace(/<the account id[^']*/, id));
  const before = planOf(email, "current_period_end + interval '1 month'");
  extend();
  expect(planOf(email, 'current_period_end'), 'one more month on top of the free one').toBe(before);
  setPlan(email, '-10 days');
  extend();
  expect(oneMonth(email), 'after it ended: a month from now').toBe('t');
  setPlan(email, 'infinity');
  extend();
  expect(planOf(email, 'current_period_end')).toBe('infinity');
});

test('a plan without an end keeps syncing', async ({ page }) => {
  const email = newEmail('unlimited');
  await openApp(page, '#/tasks');
  await signUp(page, email);
  await expectSynced(page, email);
  // The statement the file gives, taken from the file
  const given = readText(FILE).match(/--\s+(insert into[\s\S]*?returning user_id, current_period_end;)/)?.[1].replace(/\r?\n--/g, '\n') ?? '';
  expect(sql(given.replace('you@example.com', email))).toMatch(/\|infinity$/);
  await page.reload();
  await expectSynced(page, email);
  await addTask(page, 'No end in sight');
  await expect.poll(() => savedData(email)).toContain('No end in sight');
});

test('nobody can give themselves a month', async ({ request }) => {
  const email = newEmail('no-self-service');
  expect((await signUpByRequest(request, email)).ok()).toBe(true);
  setPlan(email, '-1 minute');
  const api = await restAs(request, email);
  expect((await api.send('POST', 'rpc/start_free_month')).status).toBeGreaterThanOrEqual(400);
  expect((await api.send('DELETE', `sync_plans?user_id=eq.${api.userId}`)).status).toBe(403);
  expect(await api.get('rpc/has_sync_plan')).toBe(false);
});

test('running the file gives older accounts a month from now and leaves every existing plan alone', async ({ request }) => {
  const [none, ended, unlimited] = [newEmail('older'), newEmail('older-ended'), newEmail('older-unlimited')];
  sql('drop function public.start_free_month() cascade');
  try {
    for (const email of [none, ended, unlimited]) expect((await signUpByRequest(request, email)).ok()).toBe(true);
    expect(planOf(none, 'count(*)'), 'the way back really stops it').toBe('0');
    setPlan(ended, '-1 day');
    setPlan(unlimited, 'infinity');
  } finally {
    sql(readText(FILE));
  }
  const before = planOf(ended, 'current_period_end');
  sql(readText(FILE));
  expect(oneMonth(none)).toBe('t');
  expect(planOf(ended, 'current_period_end')).toBe(before);
  expect(planOf(unlimited, 'current_period_end')).toBe('infinity');
});

test('when the plan can\'t be added, the sign-up still works', async ({ request }) => {
  const email = newEmail('no-table');
  sql('alter table public.sync_plans rename to sync_plans_away');
  try {
    expect((await signUpByRequest(request, email)).ok()).toBe(true);
  } finally {
    sql('alter table public.sync_plans_away rename to sync_plans');
  }
  expect(sql(`select count(*) from auth.users where email = '${email}'`)).toBe('1');
  expect(planOf(email, 'count(*)')).toBe('0');
});
