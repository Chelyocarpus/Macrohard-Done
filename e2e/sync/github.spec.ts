import { test, expect } from '../support/test.ts';
import { addTask, goTo, openApp, pageTitle, row } from '../support/app.ts';
import { accountEntry, authorize, expectSynced, goToGitHub, newEmail, openAccount, signUp } from '../support/account.ts';
import { accounts, savedData, savedProfiles, sessions, waysIn } from '../support/db.ts';

/** A GitHub name that belongs to this address only */
const loginFor = (email: string) => email.split('@')[0];

test('signing in with GitHub comes back to the same page, signed in, with a clean address', async ({ page }) => {
  const email = newEmail('octo');
  await openApp(page, '#/tasks');
  await addTask(page, 'Before GitHub');
  await goTo(page, 'Planned');
  await goToGitHub(page);
  await authorize(page, { login: loginFor(email), email });

  await expectSynced(page, loginFor(email));
  await expect(page).toHaveURL('http://localhost:4181/#/planned');
  await expect(pageTitle(page)).toHaveText('Planned');
  await expect(page.getByRole('dialog')).toBeHidden();
  expect(waysIn(email)).toBe('github');
  await expect.poll(() => savedData(email)).toContain('Before GitHub');

  await goTo(page, 'Settings');
  await expect(page.getByRole('region', { name: 'Account' })).toContainText(`Signed in with GitHub as ${loginFor(email)}`);
  await page.reload();
  await expectSynced(page, loginFor(email));
});

test('signing in again on another device reaches the same account', async ({ page, newDevice }) => {
  const email = newEmail('octo-again');
  await openApp(page, '#/tasks');
  await addTask(page, 'Kept in the account');
  await goToGitHub(page);
  await authorize(page, { login: loginFor(email), email });
  await expect.poll(() => savedData(email)).toContain('Kept in the account');

  const second = await (await newDevice()).newPage();
  await openApp(second, '#/tasks');
  await goToGitHub(second);
  await authorize(second, { login: loginFor(email), email });
  await expect(row(second, 'Kept in the account')).toBeVisible();
  expect(accounts(email)).toBe(1);
  expect(sessions(email)).toBe(2);
});

test('cancelling on GitHub explains itself, cleans the address, and can be tried again', async ({ page }) => {
  const email = newEmail('octo-cancel');
  await openApp(page, '#/tasks');
  await goToGitHub(page);
  await page.getByRole('button', { name: 'Cancel' }).click();

  const dialog = page.getByRole('dialog', { name: 'Sign in' });
  await expect(dialog.getByRole('alert')).toContainText('GitHub sign-in was cancelled');
  await expect(page).not.toHaveURL(/error/);
  await goToGitHub(page);
  await authorize(page, { login: loginFor(email), email });
  await expectSynced(page, loginFor(email));
});

test('an old return address signs nobody in and is removed from the address bar', async ({ page }) => {
  await page.goto('./?code=11111111-2222-3333-4444-555555555555');
  await expect(page.getByRole('dialog', { name: 'Sign in' }).getByRole('alert')).toContainText('already used or has expired');
  await expect(page).not.toHaveURL(/code=/);
  await expect(accountEntry(page, 'Sign in')).toBeVisible();
});

test('an app address that is not on Supabase\'s list never receives the sign-in', async ({ page }) => {
  const email = newEmail('octo-unlisted');
  await page.goto('http://app.localhost:4184/#/tasks');
  await goToGitHub(page);
  await authorize(page, { login: loginFor(email), email });

  // Supabase sends the person to its Site URL instead, where the code is useless: the other half of it stayed at app.localhost
  await expect(page).toHaveURL(/^http:\/\/localhost:4181\//);
  await expect(page.getByRole('dialog', { name: 'Sign in' }).getByRole('alert')).toBeVisible();
  expect(sessions(email)).toBe(0);
  await page.goto('http://app.localhost:4184/#/tasks');
  await expect(accountEntry(page, 'Sign in')).toBeVisible();
});

test.describe('an email account and a GitHub account', () => {
  test('with the same verified address are one account, and the app says so', async ({ page, newDevice }) => {
    const email = newEmail('linked');
    await openApp(page, '#/tasks');
    await addTask(page, 'From the email account');
    await signUp(page, email);
    await expect.poll(() => savedData(email)).toContain('From the email account');

    const second = await (await newDevice()).newPage();
    await openApp(second, '#/tasks');
    await goToGitHub(second);
    await authorize(second, { login: loginFor(email), email });
    await expect(row(second, 'From the email account')).toBeVisible();
    expect(accounts(email)).toBe(1);
    expect(waysIn(email)).toBe('email,github');
    await expect(await openAccount(second, loginFor(email))).toContainText('can be entered with email and with GitHub');
  });

  test('with different addresses are two accounts', async ({ page, newDevice }) => {
    const [mail, github] = [newEmail('apart-mail'), newEmail('apart-github')];
    await openApp(page, '#/tasks');
    await addTask(page, 'Private to the email account');
    await signUp(page, mail);
    await expect.poll(() => savedData(mail)).toContain('Private to the email account');

    const second = await (await newDevice()).newPage();
    await openApp(second, '#/tasks');
    await goToGitHub(second);
    await authorize(second, { login: loginFor(github), email: github });
    await expectSynced(second, loginFor(github));
    await expect(row(second, 'Private to the email account')).toBeHidden();
    expect(waysIn(mail)).toBe('email');
    expect(waysIn(github)).toBe('github');
  });

  // Why the README says to turn "Confirm email" on together with GitHub sign-in. This stack has it off, and Supabase then counts
  // every address as verified. With it on, Supabase refuses this sign-in ("Unverified email with github").
  test('are joined even for an address GitHub has not verified, while "Confirm email" is off', async ({ page, newDevice }) => {
    const email = newEmail('unverified');
    await openApp(page, '#/tasks');
    await signUp(page, email);
    await expect.poll(() => savedProfiles(email)).toBe('Personal');

    const second = await (await newDevice()).newPage();
    await openApp(second, '#/tasks');
    await goToGitHub(second);
    await authorize(second, { login: `other-${loginFor(email)}`, email, verified: false });
    await expectSynced(second, `other-${loginFor(email)}`);
    expect(accounts(email)).toBe(1);
    expect(waysIn(email)).toBe('email,github');
  });
});

for (const { on, options } of [
  { on: 'a computer', options: {} },
  { on: 'a phone', options: { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true } },
]) {
  test.describe(`on ${on}`, () => {
    test.use(options);

    test('cancelling on GitHub comes back to Settings when the sign-in started there', async ({ page }) => {
      await openApp(page, '#/settings');
      await page.getByRole('region', { name: 'Account' }).getByRole('button', { name: 'Sign in' }).click();
      await goToGitHub(page);
      await page.getByRole('button', { name: 'Cancel' }).click();

      const dialog = page.getByRole('dialog', { name: 'Sign in' });
      await expect(dialog.getByRole('alert')).toContainText('GitHub sign-in was cancelled');
      await expect(page).toHaveURL('http://localhost:4181/#/settings');
      await dialog.getByRole('button', { name: 'Close sign in' }).click();
      await expect(pageTitle(page)).toHaveText('Settings');
    });
  });
}
