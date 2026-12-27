import type { Locator, Page } from '@playwright/test';
import { test, expect } from '../support/test.ts';
import { addTask, createList, goTo, openApp, row, sidebar } from '../support/app.ts';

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

/** The labels under the four buttons of a task's details: none is cut off, at the side or at the bottom */
async function expectWholeLabels(details: Locator, labels = ['Duplicate', 'Pin', 'Complete', 'Move']): Promise<void> {
  for (const label of labels) {
    const cut = await details.getByText(label, { exact: true }).evaluate((element) => Math.max(element.scrollHeight - element.clientHeight, element.scrollWidth - element.clientWidth));
    expect(cut, `${label}: pixels cut off`).toBeLessThanOrEqual(0);
  }
}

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

      await expectWholeLabels(details);
    });
  });
}

for (const width of [390, 360, 320]) {
  test(`the buttons show their whole label with extra large text on a ${width}px phone`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await openApp(page, '#/settings');
    await page.getByRole('radio', { name: /^Extra large/ }).click();
    await page.goto('./#/tasks');
    await addTask(page, 'Pack bags');
    const details = await open(page, 'Pack bags');
    // Nor is "Move" out of reach: the four fit in their bar, or (a wide font, 320px) the bar scrolls. Which of the two it is
    // depends on the fonts of the computer that runs this.
    const bar = details.getByRole('button', { name: 'Duplicate task' }).locator('xpath=ancestor::div[contains(@class, "grid")][1]');
    const reachable = () => bar.evaluate((element) => {
      const scrollable = getComputedStyle(element).overflowX === 'auto'; // "hidden" can be scrolled by a script, but not by a person
      if (scrollable) element.scrollLeft = element.scrollWidth;
      const whole = element.lastElementChild!.getBoundingClientRect().right <= element.getBoundingClientRect().right + 0.5;
      element.scrollLeft = 0;
      return whole;
    });
    await expectWholeLabels(details);
    expect(await reachable()).toBe(true);
    // The longest labels there can be at once
    await details.getByRole('button', { name: 'Pin to list' }).click();
    await expectWholeLabels(details, ['Duplicate', 'Unpin', 'Complete', 'Move']);
    expect(await reachable()).toBe(true);
    // The widest font there is likely to be: still whole, and still reachable
    await bar.evaluate((element) => { element.style.fontFamily = 'Verdana, "DejaVu Sans", sans-serif'; });
    await expectWholeLabels(details, ['Duplicate', 'Unpin', 'Complete', 'Move']);
    expect(await reachable()).toBe(true);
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

test('the star of an important task is gold in both themes, with an edge that stands out from every row', async ({ page }) => {
  await openApp(page, '#/tasks');
  await addTask(page, 'Matters');
  await row(page, 'Matters').getByRole('button', { name: 'Mark as important' }).click();
  const star = row(page, 'Matters').getByRole('button', { name: 'Remove importance' }).locator('svg');
  const colours = () => star.evaluate((element) => {
    // Contrast of the edge with the row in each state it can have
    const channels = (text: string) => text.match(/[\d.]+/g)!.slice(0, 3).map(Number);
    const light = (text: string) => {
      const [r, g, b] = channels(text).map((v) => v / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const root = getComputedStyle(document.documentElement);
    const { fill, stroke } = getComputedStyle(element);
    const contrast = ['--c-canvas', '--c-sidebar', '--c-hover', '--c-line'].map((name) => {
      const [low, high] = [light(stroke), light(root.getPropertyValue(name))].sort((a, b) => a - b);
      return (high + 0.05) / (low + 0.05);
    });
    return { fill, weakest: Math.min(...contrast) };
  });
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
    await expect.poll(async () => (await colours()).fill, colorScheme).toBe('rgb(242, 185, 59)');
    await expect.poll(async () => (await colours()).weakest, colorScheme).toBeGreaterThanOrEqual(3);
  }
});

test('"Completed" looks like the other headings and opens and closes its tasks', async ({ page }) => {
  await openApp(page, '#/tasks');
  for (const title of ['First', 'Second']) await addTask(page, title);
  await row(page, 'First').getByRole('button', { name: 'Pin to the top of the list' }).click();
  await row(page, 'Second').getByRole('button', { name: /^Complete task/ }).click();

  const heading = page.getByRole('heading', { level: 3, name: 'Completed 1' });
  const toggle = heading.getByRole('button');
  const look = (target: Locator) => target.evaluate((element) => {
    const { fontSize, fontWeight, textTransform, letterSpacing, color } = getComputedStyle(element);
    return { fontSize, fontWeight, textTransform, letterSpacing, color };
  });
  expect(await look(toggle)).toEqual(await look(page.getByRole('heading', { level: 3, name: 'Pinned 1' })));

  const done = page.getByRole('list', { name: 'Completed tasks' });
  // The arrow is drawn pointing down; turned a quarter to the left it points right
  const arrow = () => toggle.locator('svg').evaluate((element) => {
    const { transform } = getComputedStyle(element);
    const { a, b } = new DOMMatrix(transform === 'none' ? '' : transform);
    return Math.round(Math.atan2(b, a) * 180 / Math.PI);
  });
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await expect(done).toBeVisible();
  await expect.poll(arrow).toBe(0);
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(done).toHaveCount(0);
  await expect.poll(arrow).toBe(-90);
});

test('the filters in Search look alike, unset and set', async ({ page }) => {
  await openApp(page, '#/tasks');
  await addTask(page, 'Matters today');
  await row(page, 'Matters').getByRole('button', { name: 'Mark as important' }).click();
  await page.goto('./#/search');
  const important = page.getByRole('button', { name: 'Important', exact: true });
  const date = page.getByRole('combobox', { name: 'Due date' });
  const look = (target: Locator) => target.evaluate((element) => {
    const { borderColor, backgroundColor, color, borderRadius, height } = getComputedStyle(element);
    return { borderColor, backgroundColor, color, borderRadius, height, top: element.getBoundingClientRect().top };
  });
  const unset = await look(important);
  for (const name of ['List', 'Tag', 'Due date']) expect(await look(page.getByRole('combobox', { name, exact: true })), name).toEqual(unset);

  await date.selectOption('Today');
  await important.click();
  await page.mouse.move(0, 0);
  await expect(row(page, 'Matters')).toBeVisible();
  await expect.poll(async () => (await look(date)).borderColor).not.toBe(unset.borderColor);
  // Compared again until both have finished changing colour
  await expect(async () => expect(await look(date)).toEqual(await look(important))).toPass({ timeout: 5000 });

  await page.getByRole('button', { name: 'Clear filters' }).click();
  await expect(date).toHaveValue('any');
});

test('a tag that is deleted while Search filters by it stops filtering', async ({ page }) => {
  await openApp(page, '#/tasks');
  await addTask(page, 'Untagged');
  const manager = async () => sidebar(page).getByRole('button', { name: 'Manage tags' }).click();
  await manager();
  await page.getByRole('button', { name: 'New tag', exact: true }).click();
  await page.getByPlaceholder('Enter tag name').fill('outside');
  await page.getByRole('button', { name: 'Create tag', exact: true }).click();
  await page.getByRole('button', { name: 'Close', exact: true }).click();

  await page.goto('./#/search');
  const tag = page.getByRole('combobox', { name: 'Tag', exact: true });
  await tag.selectOption('#outside');
  await expect(page.getByText('No tasks match these filters')).toBeVisible();

  await manager();
  await page.getByRole('button', { name: 'Delete tag outside' }).click();
  await page.getByRole('button', { name: /^Remov/ }).click();
  await page.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(tag).toHaveValue('');
  await expect(page.getByRole('button', { name: 'Clear filters' })).toHaveCount(0);
  await expect(page.getByText('Search all your tasks')).toBeVisible();
});

test('a list that is deleted while Search filters by it stops filtering', async ({ page }) => {
  await openApp(page);
  await addTask(page, 'Elsewhere today');
  await createList(page, 'Garden');
  await goTo(page, 'Garden');
  await addTask(page, 'Plant bulbs');

  await page.goto('./#/search');
  const list = page.getByRole('combobox', { name: 'List', exact: true });
  await list.selectOption('Garden');
  await page.getByRole('combobox', { name: 'Due date' }).selectOption('Today');
  await expect(page.getByText('No tasks match these filters')).toBeVisible();

  await sidebar(page).getByText('Garden', { exact: true }).click({ button: 'right' });
  await page.getByRole('button', { name: 'Remove list' }).click();
  await expect(list).toHaveValue('');
  // The other filter still counts
  await expect(row(page, 'Elsewhere')).toBeVisible();
});

test('Settings > Account says once how to sync', async ({ page }) => {
  await openApp(page, '#/settings');
  const account = page.getByRole('region', { name: 'Account' });
  await expect(account.getByText(/saved on this device only/)).toHaveCount(1);
  await expect(account.getByText('Sign in to keep your tasks in sync on all your devices.')).toHaveCount(0);
});
