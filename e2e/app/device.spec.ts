import { test, expect } from '../support/test.ts';
import { addTask, createList, goTo, message, openApp, pageTitle, row, sidebar } from '../support/app.ts';

test('a backup file brings everything back on another device', async ({ page, newDevice }, info) => {
  await openApp(page);
  await createList(page, 'Groceries');
  await goTo(page, 'Groceries');
  await addTask(page, 'Milk');
  await goTo(page, 'Settings');
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Export a backup' }).click()]);
  const file = info.outputPath('backup.json');
  await download.saveAs(file);

  const other = await (await newDevice()).newPage();
  await openApp(other, '#/settings');
  await other.locator('input[type=file][aria-label="Choose a backup file to import"]').setInputFiles(file);
  const preview = other.getByRole('group', { name: 'Import preview' });
  await expect(preview).toContainText('1 task');
  await preview.getByRole('button', { name: 'Replace my data' }).click();
  await goTo(other, 'Groceries');
  await expect(row(other, 'Milk')).toBeVisible();
});

test('a file that is not a backup changes nothing', async ({ page }) => {
  await openApp(page, '#/tasks');
  await addTask(page, 'Keep me');
  await goTo(page, 'Settings');
  await page.locator('input[type=file][aria-label="Choose a backup file to import"]')
    .setInputFiles({ name: 'holiday.json', mimeType: 'application/json', buffer: Buffer.from('{"photos":[]}') });
  await expect(page.getByRole('group', { name: 'Import preview' })).toBeHidden();
  await goTo(page, 'Tasks');
  await expect(row(page, 'Keep me')).toBeVisible();
});

test('"Remove all data" also removes what syncing kept, when the sync server was removed before', async ({ page }) => {
  await openApp(page, '#/tasks');
  await addTask(page, 'Private');
  // What a sync leaves on the device (src/sync/syncRecords.ts), with the note that says it is in use
  const inDatabase = (add: boolean) => page.evaluate((write) => new Promise<number>((resolve, reject) => {
    const opening = indexedDB.open('macrohard-done-sync', 1);
    opening.onerror = () => reject(new Error('the database did not open'));
    opening.onupgradeneeded = () => { opening.result.createObjectStore('records', { keyPath: 'profileId' }); };
    opening.onsuccess = () => {
      const transaction = opening.result.transaction('records', 'readwrite');
      const store = transaction.objectStore('records');
      if (write) { store.put({ profileId: 'default', rows: [['task:a', 'Private']] }); localStorage.setItem('todo-clone-sync-meta', '{}'); }
      const amount = store.count();
      transaction.oncomplete = () => { opening.result.close(); resolve(amount.result); };
    };
  }), add);
  await inDatabase(true);
  await page.reload();
  await expect(row(page, 'Private')).toBeVisible();
  await page.waitForTimeout(500);
  expect(await inDatabase(false), 'still in use').toBe(1);
  await goTo(page, 'Settings');
  await page.getByRole('button', { name: 'Remove all data…' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Remove everything' }).click();
  await expect.poll(() => inDatabase(false)).toBe(0);
});

test('two windows of the app show each other\'s changes', async ({ page, context }) => {
  await openApp(page, '#/tasks');
  const second = await context.newPage();
  await openApp(second, '#/tasks');
  await addTask(page, 'From window one');
  await expect(row(second, 'From window one')).toBeVisible();
  await addTask(second, 'From window two');
  await expect(row(page, 'From window two')).toBeVisible();
  await expect(row(page, 'From window one')).toBeVisible();
});

test('the dark theme is applied and remembered', async ({ page }) => {
  await openApp(page, '#/settings');
  const background = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  const light = await background();
  await page.getByRole('radiogroup', { name: 'Theme' }).getByRole('radio', { name: /^Dark/ }).click();
  await expect(page.locator('html')).toHaveClass(/dark/);
  await expect.poll(background).not.toBe(light);
  await page.reload();
  await expect(page.locator('html')).toHaveClass(/dark/);
});

test('the app opens and saves without a connection once it was visited', async ({ page, context }) => {
  await openApp(page, '#/tasks');
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  await page.reload(); // now the service worker serves the page and has kept its files
  await expect(pageTitle(page)).toBeVisible();
  await page.waitForLoadState('networkidle');

  await context.setOffline(true);
  await page.reload();
  await addTask(page, 'Written offline');
  await page.reload();
  await expect(row(page, 'Written offline')).toBeVisible();
});

test('a server that does not answer is not saved', async ({ page }) => {
  await openApp(page, '#/settings');
  const account = page.getByRole('region', { name: 'Account' });
  await account.getByRole('textbox', { name: 'Project address' }).fill('http://127.0.0.1:9');
  await account.getByRole('textbox', { name: 'Public anon key' }).fill('sb_publishable_not_a_real_key_000000');
  await account.getByRole('button', { name: 'Connect' }).click();
  await expect(account.getByRole('alert')).toContainText('Could not reach that address');
  await page.reload();
  await expect(account.getByRole('button', { name: 'Connect' })).toBeVisible();
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test('Lists and the page are separate screens, and Back returns to Lists', async ({ page }) => {
    await openApp(page);
    await sidebar(page).getByRole('button', { name: 'Tasks', exact: true }).tap();
    await expect(pageTitle(page)).toHaveText('Tasks');
    await expect(sidebar(page)).toBeHidden();
    await addTask(page, 'On the go');
    await expect(message(page, 'Added to Tasks')).toBeVisible();
    await expect(row(page, 'On the go')).toBeVisible();

    await page.goBack();
    await expect(sidebar(page).getByRole('button', { name: 'Tasks, 1 open' })).toBeVisible();
    // Nothing is wider than the screen
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  });
});
