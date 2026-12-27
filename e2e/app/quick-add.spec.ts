import type { Page } from '@playwright/test';
import { test, expect } from '../support/test.ts';
import { addTask, createList, goTo, message, openApp, row, sidebar } from '../support/app.ts';

const field = (page: Page) => page.getByRole('textbox', { name: 'New task name' });
const chips = (page: Page) => page.getByRole('list', { name: 'What your shortcuts do' });
const helpButton = (page: Page) => page.getByRole('button', { name: 'What you can type' });
const helpText = (page: Page) => page.getByText('Marks it important', { exact: true });

async function createTag(page: Page, name: string): Promise<void> {
  await sidebar(page).getByRole('button', { name: 'Manage tags' }).click();
  const dialog = page.getByRole('dialog', { name: 'Manage tags' });
  await dialog.getByRole('button', { name: 'New tag', exact: true }).click();
  await dialog.getByPlaceholder('Enter tag name').fill(name);
  await dialog.locator('form').getByRole('button', { name: /^(Create|Save|Add)/ }).click();
  await expect(dialog.getByRole('button', { name: `Edit tag ${name}` })).toBeVisible();
  await dialog.getByRole('button', { name: 'Close' }).click();
  await expect(dialog).toBeHidden();
}

test('the add bar shows what each shortcut will do, and the task gets exactly that', async ({ page }) => {
  await openApp(page, '#/tasks');
  await createTag(page, 'work');
  await createList(page, 'Clients');
  await goTo(page, 'Tasks');
  await page.keyboard.press('n');
  await field(page).fill('Ship invoice #work ! tomorrow 15:00 ~30m @Clients');

  await expect(chips(page).getByRole('listitem')).toHaveText([
    '#workTag work', '!Important', 'tomorrowDue tomorrow', /^15:003:00\sPM$/, '~30mReminder 30 min before', '@ClientsList Clients',
  ]);
  await field(page).press('Enter');
  await expect(chips(page)).toBeHidden();
  await goTo(page, 'Clients');
  await expect(row(page, 'Ship invoice')).toContainText('#work');
  await expect(row(page, 'Ship invoice')).toContainText(/Tomorrow.*3:00\sPM/);
});

test('a mistyped tag is pointed out before the task is added', async ({ page }) => {
  await openApp(page, '#/tasks');
  await page.keyboard.press('n');
  await field(page).fill('Ship invoice #wrok !');
  await expect(chips(page).getByRole('listitem').first()).toHaveText('#wrokNo tag with this name, stays in the title');
  await field(page).fill('!');
  await expect(page.getByText('Add a title too.', { exact: false }).first()).toBeVisible();
});

test('the chips follow the clock while the bar stays open', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-11-25T14:59:30+01:00') });
  await openApp(page, '#/tasks');
  await page.keyboard.press('n');
  await field(page).fill('Call Mom 15:00 ~30m');
  await expect(chips(page).getByRole('listitem').first()).toHaveText(/Due today 3:00\sPM/);
  await expect(chips(page)).toContainText('that time has already passed');
  await page.clock.runFor(32_000);
  await expect(chips(page).getByRole('listitem').first()).toHaveText(/Due tomorrow 3:00\sPM/);
  await expect(chips(page)).not.toContainText('already passed');
});

test('the message about the last task does not cover the chips of the next one', async ({ page }) => {
  await openApp(page, '#/tasks');
  await addTask(page, 'First task');
  await field(page).fill('Second task ! tomorrow 15:00');
  const toast = message(page, 'Added to Tasks');
  await expect(toast).toBeVisible();
  await expect(async () => {
    const above = await toast.boundingBox();
    const below = await chips(page).boundingBox();
    expect(above!.y + above!.height).toBeLessThanOrEqual(below!.y);
  }).toPass({ timeout: 3_000 });
});

test('the ? help leaves the cursor in the field, and Escape closes only the help', async ({ page }) => {
  await openApp(page, '#/tasks');
  await page.keyboard.press('n');
  await field(page).fill('Call Mom');
  await helpButton(page).click();
  await expect(helpText(page)).toBeVisible();
  await expect(field(page)).toBeFocused();
  await page.keyboard.type(' !');
  await expect(chips(page)).toBeVisible();
  await expect(helpText(page)).toBeVisible();

  await page.keyboard.press('Escape');
  await expect(helpText(page)).toBeHidden();
  await expect(field(page)).toHaveValue('Call Mom !');
  await page.keyboard.press('Escape');
  await expect(field(page)).toBeHidden();

  // It does not come back by itself with the bar
  await page.keyboard.press('n');
  await expect(field(page)).toBeVisible();
  await expect(helpText(page)).toBeHidden();
});

test('the Quick Add window has the same chips and help', async ({ page }) => {
  await openApp(page, '#/tasks');
  await page.keyboard.press('Control+n');
  const dialog = page.getByRole('dialog', { name: 'Quick add task' });
  await dialog.getByRole('textbox').fill('Call Mom ! tomorrow');
  await expect(chips(page).getByRole('listitem')).toHaveText(['!Important', 'tomorrowDue tomorrow']);
  await helpButton(page).click();
  await expect(helpText(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(helpText(page)).toBeHidden();
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
});

for (const [held, size] of [['upright', { width: 360, height: 640 }], ['sideways', { width: 640, height: 340 }]] as const) test(`on a phone held ${held} the chips and the help fit on the screen`, async ({ page }) => {
  await page.setViewportSize(size);
  await openApp(page, '#/tasks');
  await page.getByRole('main').getByRole('button', { name: /^Add a task/ }).click();
  await field(page).fill('Ship invoice #a-very-long-tag-name-that-nobody-has-made-yet-at-all ! tomorrow 15:00 ~30m @Clients');
  await helpButton(page).click();
  await expect(page.getByText('Adds a tag you already have', { exact: true })).toBeInViewport();
  // The help scrolls; the chips stay in sight under it
  await expect(chips(page).getByRole('listitem').first()).toBeInViewport({ ratio: 1 });
  for (const chip of await chips(page).getByRole('listitem').all()) {
    const box = (await chip.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(size.width);
  }
});
