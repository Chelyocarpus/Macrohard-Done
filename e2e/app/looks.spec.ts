import type { Locator, Page } from '@playwright/test';
import { test, expect } from '../support/test.ts';
import { addTask, openApp, row } from '../support/app.ts';

// Things only a drawn page can show: where parts sit, whether text is cut off, which colour is used.

/** The details of a task, in the pane of a wide window (a landmark) as well as over the list (a dialog) */
const panel = (page: Page): Locator => page.getByLabel('Task details', { exact: true });

async function open(page: Page, title: string): Promise<Locator> {
  await row(page, title).getByText(title, { exact: true }).click();
  await expect(panel(page).getByRole('textbox', { name: 'Task title' })).toHaveValue(title);
  return panel(page);
}

/** Adds steps to the task whose details are open */
async function addSteps(details: Locator, steps: string[]): Promise<void> {
  await details.getByRole('button', { name: 'Add step' }).click();
  const field = details.getByRole('textbox', { name: 'New step' });
  for (const step of steps) {
    await field.fill(step);
    await field.press('Enter');
  }
  await field.press('Escape');
}

/** Where the words themselves are, without the padding of the box around them */
const textBox = (target: Locator) => target.evaluate((element) => {
  const range = document.createRange();
  range.selectNodeContents(element);
  const { left, top, height } = range.getBoundingClientRect();
  return { left, middle: top + height / 2 };
});

const backgroundOf = (target: Locator) => target.evaluate((element) => getComputedStyle(element).backgroundColor);

for (const [name, width, height] of [['wide', 1280, 800], ['tablet', 900, 800], ['phone', 390, 844]] as const) {
  test.describe(`${name} window`, () => {
    test.use({ viewport: { width, height } });

    test('the task details cover the full height, from the list and from a search', async ({ page }) => {
      await openApp(page, '#/tasks');
      // Not the first row and not the last one: the space between rows must not reach the panel
      for (const title of ['One', 'Two', 'Three']) await addTask(page, title);
      const inWindow = async () => {
        const box = await panel(page).boundingBox();
        return box && { top: box.y, bottom: box.y + box.height };
      };
      await open(page, 'Two');
      await expect.poll(inWindow).toEqual({ top: 0, bottom: height });
      await panel(page).getByRole('button', { name: 'Done', exact: true }).click();
      await expect(panel(page).getByRole('textbox', { name: 'Task title' })).toHaveCount(0);

      await page.goto('./#/search');
      await page.getByRole('combobox', { name: /list/i }).selectOption({ index: 1 });
      await open(page, 'Two');
      await expect.poll(inWindow).toEqual({ top: 0, bottom: height });
    });

    test('steps line up with the title, and the buttons show their whole label', async ({ page }) => {
      await openApp(page, '#/tasks');
      await addTask(page, 'Pack bags');
      const details = await open(page, 'Pack bags');
      await addSteps(details, ['Clothes', 'Charger']);

      const title = (await details.getByRole('textbox', { name: 'Task title' }).boundingBox())!;
      const step = await textBox(details.getByText('Clothes', { exact: true }));
      const next = await details.getByRole('button', { name: 'Next step' }).evaluate((button) => {
        const range = document.createRange();
        range.selectNode(button.lastChild!);
        return range.getBoundingClientRect().left;
      });
      expect(Math.abs(step.left - title.x)).toBeLessThanOrEqual(1);
      expect(Math.abs(next - title.x)).toBeLessThanOrEqual(1);

      const circle = (await details.getByRole('checkbox', { name: 'Mark step "Clothes" as done' }).boundingBox())!;
      expect(Math.abs(circle.y + circle.height / 2 - step.middle)).toBeLessThanOrEqual(1);

      for (const label of ['Duplicate', 'Pin', 'Complete', 'Move']) {
        const cut = await details.getByText(label, { exact: true }).evaluate((element) => element.scrollHeight - element.clientHeight);
        expect(cut, `${label}: pixels cut off`).toBeLessThanOrEqual(0);
      }
    });
  });
}

for (const colorScheme of ['light', 'dark'] as const) {
  test(`done has one colour in the list, the details and the steps in the ${colorScheme} theme`, async ({ page }) => {
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
    await openApp(page, '#/tasks');
    await addTask(page, 'Pack bags');
    let details = await open(page, 'Pack bags');
    await addSteps(details, ['Clothes']);
    await details.getByRole('checkbox', { name: 'Mark step "Clothes" as done' }).click();
    await details.getByRole('button', { name: 'Done', exact: true }).click();

    // The same step, ticked in the row itself (a completed row no longer shows its steps)
    await row(page, 'Pack bags').getByRole('button', { name: /steps done/ }).click();
    const inRow = await row(page, 'Pack bags').getByRole('checkbox', { name: 'Step: Clothes' }).evaluate((element) => getComputedStyle(element).accentColor);
    await row(page, 'Pack bags').getByRole('button', { name: /^Complete task/ }).click();
    await expect(page.getByRole('list', { name: 'Completed tasks' }).getByText('Pack bags', { exact: true })).toBeVisible();

    details = await open(page, 'Pack bags');
    const green = await backgroundOf(row(page, 'Pack bags').locator('button[aria-pressed="true"]').first());
    expect(green).not.toBe('rgba(0, 0, 0, 0)');
    await expect.poll(() => backgroundOf(details.getByRole('button', { name: 'Mark as not done' }))).toBe(green);
    await expect.poll(() => backgroundOf(details.getByRole('checkbox', { name: 'Mark step "Clothes" as not done' }))).toBe(green);
    expect(inRow).toBe(green);
  });
}

test('the sidebar uses the app\'s own name', async ({ page }) => {
  await openApp(page);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Done');
});
