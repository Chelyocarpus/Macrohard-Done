import { expect, type APIRequestContext, type Locator, type Page } from '@playwright/test';
import { sidebar } from './app.ts';

export const PASSWORD = 'Correct-horse-9-battery';

/** An address no other test uses, so tests can run side by side in one database */
export function newEmail(name: string): string {
  return `${name}-${Date.now().toString(36)}-${crypto.randomUUID().slice(0, 8)}@example.com`;
}

export async function openSignIn(page: Page): Promise<Locator> {
  await sidebar(page).getByRole('button', { name: 'Sign in' }).click();
  const dialog = page.getByRole('dialog', { name: 'Sign in' });
  await expect(dialog).toBeVisible();
  return dialog;
}

async function fillIn(dialog: Locator, email: string, password: string): Promise<void> {
  await dialog.getByLabel('Email', { exact: true }).fill(email);
  await dialog.getByLabel('Password', { exact: true }).fill(password);
}

export async function signUp(page: Page, email: string): Promise<void> {
  await openSignIn(page);
  await page.getByRole('dialog').getByRole('button', { name: 'Create an account instead' }).click();
  const dialog = page.getByRole('dialog', { name: 'Create an account' });
  await fillIn(dialog, email, PASSWORD);
  await dialog.getByRole('button', { name: 'Create account' }).click();
}

export async function signIn(page: Page, email: string, password = PASSWORD): Promise<void> {
  const dialog = await openSignIn(page);
  await fillIn(dialog, email, password);
  await dialog.getByRole('button', { name: 'Sign in', exact: true }).click();
}

/** The account's entry in the sidebar: its name, and how sync is doing */
export const accountEntry = (page: Page, name: string): Locator => sidebar(page).getByRole('button', { name: new RegExp(name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')) });

export const expectSynced = (page: Page, name: string): Promise<void> => expect(accountEntry(page, name)).toContainText('Up to date');

export async function openAccount(page: Page, name: string): Promise<Locator> {
  const dialog = page.getByRole('dialog', { name: 'Account', exact: true }); // exact: not "Your account is ready"
  if (!(await dialog.isVisible())) await accountEntry(page, name).click();
  await expect(dialog).toBeVisible();
  return dialog;
}

/** Looks for a plan that was just added, waits until syncing has started, and closes the account window */
export async function checkAgain(page: Page, name: string): Promise<void> {
  const dialog = await openAccount(page, name);
  await dialog.getByRole('button', { name: 'Check again' }).click();
  await expect(dialog.getByRole('status')).toContainText('Up to date');
  await dialog.getByRole('button', { name: 'Close sign in' }).click();
}

/** The card on the Plans page that is marked as what you have now */
export const currentPlan = (page: Page): Locator => page.getByRole('article').filter({ has: page.getByText('Current', { exact: true }) });

export async function syncNow(page: Page, name: string): Promise<void> {
  const dialog = await openAccount(page, name);
  await dialog.getByRole('button', { name: 'Sync now' }).click();
  await expect(dialog.getByRole('status')).toContainText('Up to date');
  await dialog.getByRole('button', { name: 'Close sign in' }).click();
}

/** Presses "Continue with GitHub" and waits for the page of the stand-in for GitHub (support/fakeGitHub.mjs) */
export async function goToGitHub(page: Page): Promise<void> {
  const dialog = page.getByRole('dialog', { name: 'Sign in' });
  if (!(await dialog.isVisible())) await openSignIn(page);
  await dialog.getByRole('button', { name: 'Continue with GitHub' }).click();
  await expect(page.getByRole('heading', { name: 'Authorize Macrohard Done' })).toBeVisible();
}

export async function authorize(page: Page, person: { login: string; email: string; verified?: boolean }): Promise<void> {
  await page.getByLabel('Username').fill(person.login);
  await page.getByLabel('Email', { exact: true }).fill(person.email);
  await page.getByLabel('Email is verified').setChecked(person.verified ?? true);
  await page.getByRole('button', { name: 'Authorize' }).click();
}

// ---- The server, asked directly: what someone could do who writes their own requests instead of using the app ----------

const SERVER = process.env.E2E_SUPABASE_URL ?? '';
const ANON_KEY = process.env.E2E_SUPABASE_ANON_KEY ?? '';

export interface Rest {
  userId: string;
  token: string;
  /** The sign-in as the server gave it, which is also how the app keeps it */
  session: object;
  get: (path: string) => Promise<unknown>;
  send: (method: 'POST' | 'PATCH' | 'DELETE', path: string, data?: object) => Promise<{ status: number; body: unknown }>;
}

/** Makes an account with a plain request, for tests of the server alone */
export async function makeAccount(request: APIRequestContext, email: string): Promise<Rest> {
  const made = await request.post(`${SERVER}/auth/v1/signup`, { headers: { apikey: ANON_KEY }, data: { email, password: PASSWORD } });
  expect(made.ok(), 'making an account with a plain request').toBe(true);
  return restAs(request, email);
}

/** Signs in with plain requests and returns a way to call the tables as that account */
export async function restAs(request: APIRequestContext, email: string): Promise<Rest> {
  const login = await request.post(`${SERVER}/auth/v1/token?grant_type=password`, { headers: { apikey: ANON_KEY }, data: { email, password: PASSWORD } });
  expect(login.ok(), 'signing in with plain requests').toBe(true);
  const session = (await login.json()) as { access_token: string; user: { id: string } };
  const { access_token: token, user } = session;
  const headers = { apikey: ANON_KEY, Authorization: `Bearer ${token}`, Prefer: 'return=representation' };
  return {
    userId: user.id,
    token,
    session,
    get: async (path) => (await request.get(`${SERVER}/rest/v1/${path}`, { headers })).json(),
    send: async (method, path, data) => {
      const response = await request.fetch(`${SERVER}/rest/v1/${path}`, { method, headers, data });
      const body = await response.text();
      return { status: response.status(), body: body ? (JSON.parse(body) as unknown) : null };
    },
  };
}
