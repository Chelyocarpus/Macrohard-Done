import type { Locator, Page } from '@playwright/test';
import { test, expect } from '../support/test.ts';
import { addTask, createList, goTo, openApp, openDetails, row, sidebar } from '../support/app.ts';

// The three row sizes (Settings > Appearance > Task rows): what each one shows, and how wide a page gets.

type Size = 'Compact' | 'Comfortable' | 'Minimal';

async function chooseSize(page: Page, size: Size): Promise<void> {
  await page.goto('./#/settings');
  const option = page.getByRole('radiogroup', { name: 'Task rows' }).getByRole('radio', { name: new RegExp(`^${size}`) });
  await option.click();
  await expect(option).toBeChecked();
}

/** A task in a list of its own, due today, with a tag and three steps. Leaves you in My Day. */
async function addFullTask(page: Page): Promise<void> {
  await createList(page, 'Garden');
  // Quick add only knows tags that exist
  await sidebar(page).getByRole('button', { name: 'Manage tags' }).click();
  await page.getByRole('button', { name: 'New tag', exact: true }).click();
  await page.getByPlaceholder('Enter tag name').fill('outside');
  await page.getByRole('button', { name: 'Create tag', exact: true }).click();
  await page.getByRole('button', { name: 'Close', exact: true }).click();
  await goTo(page, 'Garden');
  await addTask(page, 'Plant bulbs today #outside');
  const panel = await openDetails(page, 'Plant bulbs');
  await panel.getByRole('button', { name: 'Add step' }).click();
  const field = panel.getByRole('textbox', { name: 'New step' });
  for (const step of ['Dig', 'Water', 'Cover']) {
    await field.fill(step);
    await field.press('Enter');
  }
  await field.press('Escape');
  await panel.getByRole('button', { name: 'Done', exact: true }).click();
  await goTo(page, 'My Day');
}

const box = async (target: Locator) => {
  const found = await target.boundingBox();
  expect(found).not.toBeNull();
  return { ...found!, right: found!.x + found!.width, middle: found!.y + found!.height / 2 };
};

const title = (page: Page, text: string) => row(page, text).getByText(text, { exact: true });
const button = (page: Page, task: string, name: string | RegExp) => row(page, task).getByRole('button', { name });

test('compact rows put every detail on one line, with the list beside the tags', async ({ page }) => {
  await openApp(page);
  await addFullTask(page);
  const task = row(page, 'Plant bulbs');
  const due = await box(task.getByText('Due Today', { exact: true }));
  for (const detail of [button(page, 'Plant bulbs', /steps done/), button(page, 'Plant bulbs', /#outside/), button(page, 'Plant bulbs', 'Open list: Garden')]) {
    expect(Math.abs((await box(detail)).middle - due.middle)).toBeLessThanOrEqual(2);
  }
  await expect(button(page, 'Plant bulbs', /^Mark step/)).toHaveCount(0);
});

test('compact details wrap in a narrow row, and none is lost', async ({ page }) => {
  await openApp(page);
  await addFullTask(page);
  await page.setViewportSize({ width: 320, height: 700 });
  const task = row(page, 'Plant bulbs');
  const details = [button(page, 'Plant bulbs', /steps done/), button(page, 'Plant bulbs', /#outside/), button(page, 'Plant bulbs', 'Open list: Garden')];
  // Again until the page has settled into the small window
  await expect(async () => {
    const due = await box(task.getByText('Due Today', { exact: true }));
    expect((await box(details[2])).y).toBeGreaterThan(due.y + due.height - 1);
    const card = await box(task);
    for (const detail of details) {
      const place = await box(detail);
      expect(place.x).toBeGreaterThanOrEqual(card.x);
      expect(place.right).toBeLessThanOrEqual(card.right);
    }
  }).toPass({ timeout: 5_000 });
});

test('the note and the tags: a word and two tags in compact rows, two lines and three tags in comfortable ones', async ({ page }) => {
  await openApp(page, '#/tasks');
  await sidebar(page).getByRole('button', { name: 'Manage tags' }).click();
  for (const tag of ['one', 'two', 'three', 'four', 'five']) {
    await page.getByRole('button', { name: 'New tag', exact: true }).click();
    await page.getByPlaceholder('Enter tag name').fill(tag);
    await page.getByRole('button', { name: 'Create tag', exact: true }).click();
  }
  await page.getByRole('button', { name: 'Close', exact: true }).click();
  await addTask(page, 'Plant bulbs #one #two #three #four #five');
  const panel = await openDetails(page, 'Plant bulbs');
  const text = 'Tulips go by the fence and crocuses under the tree. '.repeat(8).trim();
  await panel.getByRole('textbox', { name: /^Add a detailed description/ }).fill(text);
  await panel.getByRole('button', { name: 'Done', exact: true }).click();

  const task = row(page, 'Plant bulbs');
  const note = task.getByText(/Tulips go by the fence/);
  await expect(task.getByText('Note', { exact: true })).toBeVisible();
  await expect(note).toHaveCount(0);
  await expect(task.getByRole('button', { name: /^Show only tasks tagged/ })).toHaveCount(2);
  await expect(task.getByText('+3')).toBeVisible();

  await chooseSize(page, 'Comfortable');
  await page.goto('./#/tasks');
  await expect(task.getByText('Note', { exact: true })).toHaveCount(0);
  const lines = await note.evaluate((element) => element.clientHeight / parseFloat(getComputedStyle(element).lineHeight));
  expect(Math.round(lines)).toBe(2);
  await expect(task.getByRole('button', { name: /^Show only tasks tagged/ })).toHaveCount(3);
  await expect(task.getByText('+2')).toBeVisible();
});

test('minimal rows show the title and due date on one line, with the My Day button but no other details', async ({ page }) => {
  await openApp(page);
  await addFullTask(page);
  await chooseSize(page, 'Minimal');
  await goTo(page, 'My Day');
  const task = row(page, 'Plant bulbs');
  await expect(button(page, 'Plant bulbs', 'In My Day: due today')).toBeVisible();
  await expect(button(page, 'Plant bulbs', 'Mark as important')).toBeVisible();
  await expect(button(page, 'Plant bulbs', 'More actions')).toBeVisible();
  await expect(button(page, 'Plant bulbs', /^Pin/)).toHaveCount(0);
  await expect(button(page, 'Plant bulbs', /steps done|#outside|Open list/)).toHaveCount(0);

  const words = await box(title(page, 'Plant bulbs'));
  const due = await box(task.getByText('Due Today', { exact: true }));
  expect(Math.abs(due.middle - words.middle)).toBeLessThanOrEqual(2);
  expect(due.x).toBeGreaterThanOrEqual(words.right);
  expect((await box(task)).height).toBeLessThanOrEqual(44);
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test('a minimal row puts the date under the title, so the title keeps its room', async ({ page }) => {
    await openApp(page, '#/tasks');
    await addTask(page, 'Water all the plants today');
    await chooseSize(page, 'Minimal');
    await page.goto('./#/tasks');
    const words = await box(title(page, 'Water all the plants'));
    const due = await box(row(page, 'Water all the plants').getByText('Due Today', { exact: true }));
    expect(due.y).toBeGreaterThanOrEqual(words.y + words.height - 1);
    expect(Math.abs(due.x - words.x)).toBeLessThanOrEqual(1);
  });

  test('a completed task keeps its "more" button, as there is no right-click', async ({ page }) => {
    await openApp(page, '#/tasks');
    await addTask(page, 'Buy stamps');
    await button(page, 'Buy stamps', /^Complete task/).click();
    const done = page.getByRole('list', { name: 'Completed tasks' }).getByRole('listitem');
    await done.getByRole('button', { name: 'More actions' }).click();
    await expect(page.getByRole('button', { name: 'Remove task' })).toBeVisible();
  });

  test('with extra large text a completed task gives its room to the title, not to the list', async ({ page }) => {
    await openApp(page, '#/settings');
    await page.getByRole('radio', { name: /^Extra large/ }).click();
    await page.goto('./#/tasks');
    await addTask(page, 'Buy new printer paper');
    await button(page, 'Buy new printer paper', /^Complete task/).click();
    await expect(page.getByRole('list', { name: 'Completed tasks' })).toBeVisible();
    await page.goto('./#/search'); // where every task names its list
    await page.getByRole('combobox', { name: /list/i }).selectOption({ index: 1 });
    await expect(title(page, 'Buy new printer paper')).toBeVisible();
    await expect(button(page, 'Buy new printer paper', /^Open list/)).toBeHidden();
    const lines = await title(page, 'Buy new printer paper').evaluate((element) => element.clientHeight / parseFloat(getComputedStyle(element).lineHeight));
    expect(Math.round(lines)).toBe(2);
  });
});

test.describe('comfortable rows', () => {
  test('tick the next step in the row, one at a time', async ({ page }) => {
    await openApp(page);
    await addFullTask(page);
    await chooseSize(page, 'Comfortable');
    await goTo(page, 'My Day');
    const task = row(page, 'Plant bulbs');
    await expect(task).toContainText('Next: Dig');

    // The next step moves under the pointer after the first click: a double click must not tick it as well
    await button(page, 'Plant bulbs', 'Mark step "Dig" as done').dblclick();
    await expect(task).toContainText('Next: Water');
    await expect(button(page, 'Plant bulbs', /1 of 3 steps done/)).toBeVisible();

    // With the keyboard: the focus stays on the circle, and goes to the row when the last step is done
    await button(page, 'Plant bulbs', 'Mark step "Water" as done').press('Enter');
    await expect(button(page, 'Plant bulbs', 'Mark step "Cover" as done')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(button(page, 'Plant bulbs', /3 of 3 steps done/)).toBeVisible();
    await expect(task).not.toContainText('Next:');
    await expect(task).toBeFocused();
  });

  test('a double click on the last step does not open the steps or the details as well', async ({ page }) => {
    await openApp(page);
    await addFullTask(page);
    await chooseSize(page, 'Comfortable');
    await goTo(page, 'My Day');
    for (const step of ['Dig', 'Water']) await button(page, 'Plant bulbs', `Mark step "${step}" as done`).click();
    // By place, as a person does: after the first click something else is there
    const circle = await box(button(page, 'Plant bulbs', 'Mark step "Cover" as done'));
    await page.mouse.dblclick(circle.x + circle.width / 2, circle.middle);
    const steps = button(page, 'Plant bulbs', /3 of 3 steps done/);
    await expect(steps).toBeVisible();
    await expect(steps).toHaveAttribute('aria-expanded', 'false');
    await expect(page.getByLabel('Task details', { exact: true })).toHaveCount(0);
  });

  test('holding Enter on the next step ticks only that one', async ({ page }) => {
    await openApp(page);
    await addFullTask(page);
    await chooseSize(page, 'Comfortable');
    await goTo(page, 'My Day');
    await button(page, 'Plant bulbs', 'Mark step "Dig" as done').focus();
    // A second `down` without an `up` is what a held key sends
    for (let i = 0; i < 4; i++) await page.keyboard.down('Enter');
    await page.keyboard.up('Enter');
    await expect(button(page, 'Plant bulbs', /1 of 3 steps done/)).toBeVisible();
  });

  test('the open list of steps replaces the next step', async ({ page }) => {
    await openApp(page);
    await addFullTask(page);
    await chooseSize(page, 'Comfortable');
    await goTo(page, 'My Day');
    await button(page, 'Plant bulbs', /steps done/).click();
    await expect(row(page, 'Plant bulbs').getByRole('checkbox', { name: 'Step: Dig' })).toBeVisible();
    await expect(row(page, 'Plant bulbs')).not.toContainText('Next:');
  });
});

for (const size of ['Compact', 'Comfortable', 'Minimal'] as const) {
  test(`a completed task is one line with its list in ${size.toLowerCase()} rows`, async ({ page }) => {
    await openApp(page);
    await addFullTask(page);
    await chooseSize(page, size);
    await goTo(page, 'My Day');
    await button(page, 'Plant bulbs', /^Complete task/).click();
    const done = page.getByRole('list', { name: 'Completed tasks' }).getByRole('listitem');
    await expect(done).toBeVisible();
    await expect(done.getByRole('button', { name: 'Open list: Garden' })).toBeVisible();
    // The check, the list and "more", which a mouse does not see: it has the right-click menu
    await expect(done.getByRole('button')).toHaveCount(3);
    const more = done.getByRole('button', { name: 'More actions' });
    expect((await box(more)).width).toBeLessThanOrEqual(1);
    expect((await box(done)).height).toBeLessThanOrEqual(52);
    await done.click({ button: 'right' });
    await expect(page.getByRole('button', { name: 'Remove task' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('button', { name: 'Remove task' })).toBeHidden();

    // Tab reaches it, shows it, and it opens the same menu
    await done.getByRole('button', { name: 'Open list: Garden' }).focus();
    await page.keyboard.press('Tab');
    await expect(more).toBeFocused();
    expect((await box(more)).width).toBeGreaterThanOrEqual(24);
    await page.keyboard.press('Enter');
    await expect(page.getByRole('button', { name: 'Remove task' })).toBeVisible();
  });
}

test('a task that was just ticked keeps its details until it moves, so the rows below do not jump', async ({ page }) => {
  await page.clock.install();
  await openApp(page);
  await addFullTask(page);
  await page.clock.pauseAt(new Date(Date.now() + 60_000));
  const before = (await box(row(page, 'Plant bulbs'))).height;
  await button(page, 'Plant bulbs', /^Complete task/).click();
  await expect(button(page, 'Plant bulbs', /^Complete task/)).toHaveAttribute('aria-pressed', 'true');
  await expect(button(page, 'Plant bulbs', /steps done/)).toBeVisible();
  expect((await box(row(page, 'Plant bulbs'))).height).toBe(before);
  await page.clock.runFor(2000);
  await expect(page.getByRole('list', { name: 'Completed tasks' }).getByText('Plant bulbs', { exact: true })).toBeVisible();
});

test.describe('on a very wide window', () => {
  test.use({ viewport: { width: 1920, height: 700 } });

  test('the title, the tasks and the add bar share one column of limited width', async ({ page }) => {
    await openApp(page, '#/tasks');
    await addTask(page, 'Buy stamps');
    await page.keyboard.press('Escape');
    const card = await box(row(page, 'Buy stamps'));
    expect(card.width).toBe(928);
    const main = await box(page.getByRole('main'));
    expect(Math.abs(card.x + card.width / 2 - (main.x + main.width / 2))).toBeLessThanOrEqual(1);

    const bar = await box(page.getByRole('main').getByRole('button', { name: /^Add a task/ }).locator('..'));
    expect(Math.abs(bar.x - card.x)).toBeLessThanOrEqual(1);
    expect(Math.abs(bar.right - card.right)).toBeLessThanOrEqual(1);
    const heading = await box(page.locator('#view-title'));
    expect(heading.x).toBeGreaterThan(card.x);
    expect(heading.x).toBeLessThan(card.x + 100);

    await page.goto('./#/search');
    await page.getByRole('combobox', { name: /list/i }).selectOption({ index: 1 });
    const result = await box(row(page, 'Buy stamps'));
    expect([result.x, result.width]).toEqual([card.x, card.width]);
  });
});
