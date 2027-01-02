import { readText } from '../support/files.ts';
import { firstLook, keepFirstLook, test, expect } from '../support/test.ts';
import { addTask, createProfile, openApp, openProfiles, pageTitle } from '../support/app.ts';
import { PASSWORD, accountEntry, authorize, currentPlan, expectSynced, goToGitHub, newEmail, openAccount, restAs, signUp } from '../support/account.ts';
import { savedChanges, savedData, setPlan, sql } from '../support/db.ts';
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
  expect(planOf(email, 'is_free_month')).toBe('t');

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
  expect(savedChanges(email)).toBe('1');
});

test('a new account sees its free month and when it ends, once, and finds it again under its name', async ({ page }) => {
  const email = newEmail('first-look');
  await openApp(page, '#/tasks');
  await keepFirstLook(page);
  await signUp(page, email);
  const plan = firstLook(page).getByRole('region', { name: 'Plan' });
  await expect(plan).toContainText('Free month');
  await expect(plan).toContainText(/Syncing is free until .+ \((28|29|30|31) days left\)/);
  await expect(firstLook(page).getByRole('status')).toContainText('Up to date');
  await firstLook(page).getByRole('button', { name: 'Got it' }).click();
  await expect(page.getByRole('dialog')).toBeHidden();
  await page.reload();
  await expectSynced(page, email);
  await expect(page.getByRole('dialog')).toBeHidden();

  setPlan(email, '3 days');
  await expect((await openAccount(page, email)).getByRole('region', { name: 'Plan' })).toContainText('(3 days left)');
  setPlan(email, '-1 minute');
  await page.reload();
  await expect(accountEntry(page, email)).toContainText('Sync plan needed');
  await expect((await openAccount(page, email)).getByRole('region', { name: 'Plan' })).toContainText('Free month ended');
});

test('the Plans page shows the price and which plan you have, before, during and after the free month', async ({ page }) => {
  const email = newEmail('plans-page');
  await openApp(page, '#/plans');
  await expect(pageTitle(page)).toHaveText('Plans');
  const sync = page.getByRole('article', { name: 'Sync' });
  await expect(sync).toContainText('€3/ month');
  await expect(sync).toContainText('New accounts start with a free month.');
  await expect(currentPlan(page)).toHaveAccessibleName('Without a plan');
  await expect(page.getByRole('button', { name: /^Add a task/ })).toBeHidden();
  await sync.getByText('Monthly', { exact: true }).click();
  await expect(sync).toContainText('Billed €4 every month, incl. VAT');

  await signUp(page, email);
  await expectSynced(page, email);
  await expect(currentPlan(page)).toHaveAccessibleName('Sync');
  await expect(sync).toContainText('Free month. Syncing is free until');
  // Signing in keeps the choice, and the prices don't read as a bill for someone who pays nothing now
  await expect(sync.getByRole('radio', { name: 'Monthly' })).toBeChecked();
  await expect(sync).toContainText('€4 if paid every month, incl. VAT');
  await sync.getByText('Yearly (save €12)').click();
  await expect(sync).toContainText('€36 if paid once a year, incl. VAT');
  await expect(sync).not.toContainText('Billed');

  // Coming back to the window later looks the plan up again
  let minutes = 0;
  const comeBack = async () => {
    await page.clock.setFixedTime(Date.now() + ++minutes * 60_000);
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  };
  // As long as the plan can't be looked up, no card is marked
  await page.route('**/rest/v1/sync_plans*', (route) => route.abort());
  await page.reload();
  await expect(sync).toContainText('Could not check your plan right now.');
  await expect(currentPlan(page)).toHaveCount(0);
  await page.unroute('**/rest/v1/sync_plans*');
  await comeBack();
  await expect(currentPlan(page)).toHaveAccessibleName('Sync');

  // The plan is gone but no sync has been refused yet: the mark and the note agree
  const account = `(select id from auth.users where email = '${email}')`;
  sql(`delete from public.sync_plans where user_id = ${account}`);
  await comeBack();
  await expect(sync).toContainText('No plan.');
  await expect(currentPlan(page)).toHaveAccessibleName('Without a plan');
  sql(`insert into public.sync_plans (user_id, current_period_end, is_free_month) values (${account}, now() + interval '1 day', true)`);

  setPlan(email, '-1 minute');
  await page.reload();
  await expect(currentPlan(page)).toHaveAccessibleName('Without a plan');
  await expect(sync).toContainText('Free month ended.');
  await expect(sync).toContainText("You can't buy or renew a plan in the app yet.");

  // Renewed while the page is open: coming back to the window shows it, without a word about buying
  setPlan(email, '20 days');
  await comeBack();
  await expect(sync).toContainText('The end date is');
  await expect(sync).toContainText('press Check again');
  await expect(sync).not.toContainText("can't buy");

  // A check that fails keeps what was known, and says so
  await page.route('**/rest/v1/sync_plans*', (route) => route.abort());
  await comeBack();
  await expect(sync).toContainText('Could not check for changes just now.');
  await expect(sync).toContainText('The end date is');
});

test('the Plans page starts with the yearly price and its total, and the switch shows the monthly one', async ({ page }) => {
  await openApp(page, '#/plans');
  const sync = page.getByRole('article', { name: 'Sync' });
  const yearly = sync.getByRole('radio', { name: 'Yearly (save €12)' });
  const monthly = sync.getByRole('radio', { name: 'Monthly' });
  await expect(yearly).toBeChecked();
  await expect(sync).toContainText('€3/ month');
  await expect(sync.getByText('Billed €36 once a year, incl. VAT')).toBeVisible();

  await sync.getByText('Monthly', { exact: true }).click();
  await expect(monthly).toBeChecked();
  await expect(sync).toContainText('€4/ month');
  await expect(sync.getByText('Billed €4 every month, incl. VAT')).toBeVisible();
  await expect(sync).not.toContainText('€36');

  await monthly.press('ArrowLeft');
  await expect(yearly).toBeChecked();
  await expect(yearly).toBeFocused();
  await expect(sync.getByText('Billed €36 once a year, incl. VAT')).toBeVisible();
  // Both prices are also there without touching the switch
  await expect(page.getByRole('row', { name: /^Price/ })).toContainText('€36 a year (€3 a month), or €4 month by month, incl. VAT');
});

test('the Plans page starts in the currency of the place, and another one can be picked', async ({ page }) => {
  const email = newEmail('plans-currency');
  // An English (US) browser in Berlin (playwright.config.ts)
  await openApp(page, '#/plans');
  const sync = page.getByRole('article', { name: 'Sync' });
  const picker = sync.getByRole('combobox', { name: 'Prices in' });
  await expect(picker).toHaveValue('EUR');
  await expect(sync.getByText('Billed €36 once a year, incl. VAT')).toBeVisible();

  await picker.selectOption('USD');
  await expect(sync).toContainText('$3.75/ month');
  await expect(sync.getByText('Billed $45 once a year', { exact: true })).toBeVisible();
  await expect(sync.getByRole('radio', { name: 'Yearly (save $15)' })).toBeChecked();
  await expect(page.getByRole('row', { name: /^Price/ })).toContainText('$45 a year ($3.75 a month), or $5 month by month');
  // Only the euro prices include VAT (run-sync.mjs)
  for (const text of ['€', 'VAT']) await expect(page.getByRole('main')).not.toContainText(text);

  // Signing in keeps the choice
  await signUp(page, email);
  await expectSynced(page, email);
  await expect(picker).toHaveValue('USD');
  await expect(sync).toContainText('$45 if paid once a year');
  await expect(sync).not.toContainText('VAT');
});

for (const { on, viewport } of [{ on: 'a computer', viewport: { width: 1280, height: 800 } }, { on: 'a phone', viewport: { width: 390, height: 844 } }]) {
  test(`"See all plans" in the account window opens the page, and Back returns, on ${on}`, async ({ page }) => {
    const email = newEmail('plans-link');
    await page.setViewportSize(viewport);
    await openApp(page);
    await signUp(page, email);
    await expectSynced(page, email);
    // Twice: the second time the page is already the current one, behind the phone's Lists screen
    for (const time of ['first', 'second']) {
      await (await openAccount(page, email)).getByRole('button', { name: 'See all plans' }).click();
      await expect(page.getByRole('dialog')).toBeHidden();
      await expect(pageTitle(page), time).toHaveText('Plans');
      await expect(page).toHaveURL(/#\/plans$/);
      await page.goBack();
      await expect(page).not.toHaveURL(/#\/plans$/);
      await expect(accountEntry(page, email)).toBeVisible();
    }
  });
}

test('2 profiles without a plan, as many as you like with one, and none is lost when it ends', async ({ page }) => {
  const email = newEmail('profiles');
  await openApp(page);
  await createProfile(page, 'Work');
  let dialog = await openProfiles(page);
  await expect(dialog).toContainText('You have 2 profiles. To add more, sign in to an account with a sync plan.');
  await expect(dialog.getByRole('textbox', { name: 'New profile name' })).toBeHidden();
  await dialog.getByRole('button', { name: 'See all plans' }).click();
  await expect(dialog).toBeHidden();
  await expect(pageTitle(page)).toHaveText('Plans');

  await signUp(page, email);
  await expectSynced(page, email);
  for (const name of ['Garden', 'Club']) await createProfile(page, name);

  setPlan(email, '-1 minute');
  await page.reload();
  await expect(accountEntry(page, email)).toContainText('Sync plan needed');
  dialog = await openProfiles(page);
  await expect(dialog.getByRole('listitem')).toHaveCount(4);
  await expect(dialog).toContainText('You keep all 4 profiles. With a sync plan you can add as many as you like.');
  await expect(dialog.getByRole('textbox', { name: 'New profile name' })).toBeHidden();
});

test('the plan shows on a server that has no free month column yet, and running the file again adds it', async ({ page }) => {
  const email = newEmail('older-server');
  sql('alter table public.sync_plans drop column is_free_month');
  try {
    await openApp(page, '#/tasks');
    await signUp(page, email); // the newer trigger fails here, which must not stop the sign-up
    await expect(accountEntry(page, email)).toContainText('Sync plan needed');
    setPlan(email, '1 month');
    await expect((await openAccount(page, email)).getByRole('region', { name: 'Plan' })).toContainText('Sync plan');
  } finally {
    sql(readText(FILE));
  }
  expect(planOf(email, 'is_free_month')).toBe('f');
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
  const given = readText('supabase/optional/hosted-plan.sql').match(/--\s+(insert into public\.sync_plans[\s\S]*?is_free_month = false;)/)?.[1].replace(/\r?\n--/g, '\n') ?? '';
  const extend = () => sql(given.replace(/<the account id[^']*/, id));
  const before = planOf(email, "current_period_end + interval '1 month'");
  extend();
  expect(planOf(email, 'current_period_end'), 'one more month on top of the free one').toBe(before);
  expect(planOf(email, 'is_free_month'), 'and no longer called the free month').toBe('f');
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
