import { test, expect } from '../support/test.ts';
import { addTask, createList, goTo, openApp, pageTitle, row, sidebar } from '../support/app.ts';

test('a list has its own address: Back, Forward and reload stay in the right place', async ({ page }) => {
  await openApp(page);
  await createList(page, 'Groceries');
  await goTo(page, 'Groceries');
  await addTask(page, 'Milk');
  await expect(page).toHaveURL(/#\/list\//);
  await goTo(page, 'Important');
  await expect(row(page, 'Milk')).toBeHidden();

  await page.goBack();
  await expect(pageTitle(page)).toHaveText('Groceries');
  await expect(row(page, 'Milk')).toBeVisible();
  await page.goForward();
  await expect(pageTitle(page)).toHaveText('Important');
  await page.goBack();
  await page.reload();
  await expect(pageTitle(page)).toHaveText('Groceries');
  await expect(row(page, 'Milk')).toBeVisible();
});

test('removing a list takes it out of the sidebar', async ({ page }) => {
  await openApp(page);
  await createList(page, 'Groceries');
  await createList(page, 'Garden');
  await sidebar(page).getByRole('button', { name: 'More actions for Groceries' }).click();
  await page.getByRole('button', { name: 'Remove list' }).click();
  await expect(sidebar(page).getByRole('button', { name: 'Groceries', exact: true })).toBeHidden();
  await expect(sidebar(page).getByRole('button', { name: 'Garden', exact: true })).toBeVisible();
});

test('search finds a task by its title and says when nothing matches', async ({ page }) => {
  await openApp(page, '#/tasks');
  await addTask(page, 'Renew passport');
  await addTask(page, 'Buy bread');
  await sidebar(page).getByRole('searchbox', { name: 'Search tasks' }).fill('passp');

  const results = page.getByRole('list', { name: 'Search results' });
  await expect(results.getByRole('listitem')).toHaveCount(1);
  await expect(results).toContainText('Renew passport');
  await sidebar(page).getByRole('searchbox', { name: 'Search tasks' }).fill('zeppelin');
  await expect(results).toBeHidden();
});

test('profiles keep their tasks apart', async ({ page }) => {
  await openApp(page, '#/tasks');
  await addTask(page, 'Personal task');
  await sidebar(page).getByRole('button', { name: 'Profile Personal' }).click();
  await page.getByText('Add or manage profiles…').click();
  const dialog = page.getByRole('dialog', { name: 'Profiles' });
  await dialog.getByRole('textbox', { name: 'New profile name' }).fill('Work');
  await dialog.getByRole('button', { name: 'Add profile' }).click();
  await expect(dialog.getByRole('listitem').filter({ hasText: 'Work' })).toBeVisible();
  await dialog.getByRole('button', { name: 'Close profiles' }).click();

  await sidebar(page).getByRole('button', { name: 'Profile Personal' }).click();
  await page.getByLabel('Profiles', { exact: true }).getByText('Work', { exact: true }).click();
  await expect(sidebar(page).getByRole('button', { name: 'Profile Work' })).toBeVisible();
  await goTo(page, 'Tasks');
  await expect(row(page, 'Personal task')).toBeHidden();

  await sidebar(page).getByRole('button', { name: 'Profile Work' }).click();
  await page.getByLabel('Profiles', { exact: true }).getByText('Personal', { exact: true }).click();
  await expect(sidebar(page).getByRole('button', { name: 'Profile Personal' })).toBeVisible();
  await goTo(page, 'Tasks');
  await expect(row(page, 'Personal task')).toBeVisible();
});

test.describe('add links', () => {
  const link = '#/add?title=From%20a%20link&text=Bring%20an%20umbrella';

  test('opening one asks first; confirming adds one task', async ({ page }) => {
    await openApp(page, link);
    const question = page.getByRole('alertdialog', { name: 'Add this task?' });
    await expect(question).toContainText('Bring an umbrella');
    await question.getByRole('button', { name: 'Add task' }).click();
    await goTo(page, 'Tasks');
    await expect(row(page, 'From a link')).toHaveCount(1);
    await page.reload();
    await expect(row(page, 'From a link')).toHaveCount(1);
    await expect(question).toBeHidden();
  });

  test('one followed while the app is open adds nothing when cancelled', async ({ page }) => {
    await openApp(page, '#/tasks');
    await page.evaluate((hash) => { window.location.hash = hash; }, link);
    const question = page.getByRole('alertdialog', { name: 'Add this task?' });
    await question.getByRole('button', { name: 'Cancel' }).click();
    await expect(question).toBeHidden();
    await expect(page).toHaveURL(/#\/tasks$/);
    await expect(row(page, 'From a link')).toBeHidden();
  });
});
