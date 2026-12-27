import { expect, type Locator, type Page } from '@playwright/test';

/** Opens the app at a place (`#/tasks`) and waits until it is drawn, so a key press right after is not lost */
export async function openApp(page: Page, hash = ''): Promise<void> {
  await page.goto(`./${hash}`);
  await expect(page.getByRole('heading').first()).toBeVisible();
}

export const sidebar = (page: Page): Locator => page.getByRole('navigation', { name: 'Lists and tags' });

/** The page's title: "My Day", "Tasks", a list's name */
export const pageTitle = (page: Page): Locator => page.getByRole('main').getByRole('heading', { level: 2 }).first();

/** Goes to a place in the sidebar by its name; its button may carry a count ("Tasks, 2 open") */
export async function goTo(page: Page, place: string): Promise<void> {
  await sidebar(page).getByRole('button', { name: new RegExp(`^${place}(, \\d+ open)?$`) }).click();
  await expect(pageTitle(page)).toHaveText(place);
}

/** Types into the add bar and presses Enter, like a person would */
export async function addTask(page: Page, text: string): Promise<void> {
  const field = page.getByRole('textbox', { name: 'New task name' });
  if (!(await field.isVisible())) await page.getByRole('main').getByRole('button', { name: /^Add a task/ }).click();
  await field.fill(text);
  await field.press('Enter');
  await expect(field).toHaveValue('');
}

/** A task's row, by its exact title */
export const row = (page: Page, title: string): Locator =>
  page.getByRole('main').getByRole('listitem').filter({ has: page.getByText(title, { exact: true }) });

export const details = (page: Page): Locator => page.getByRole('complementary', { name: 'Task details' });

export async function openDetails(page: Page, title: string): Promise<Locator> {
  await row(page, title).getByText(title, { exact: true }).click();
  await expect(details(page).getByRole('textbox', { name: 'Task title' })).toHaveValue(title);
  return details(page);
}

/** A message at the edge of the screen, by its heading */
export const message = (page: Page, heading: string): Locator =>
  page.getByRole('status').filter({ has: page.getByRole('heading', { name: heading, exact: true }) });

export async function createList(page: Page, name: string): Promise<void> {
  await sidebar(page).getByRole('button', { name: 'New list' }).click();
  const panel = page.getByRole('dialog', { name: 'New list' });
  await panel.getByRole('textbox', { name: 'List name' }).fill(name);
  await panel.getByRole('button', { name: 'Create list' }).click();
  await expect(panel).toBeHidden();
}
