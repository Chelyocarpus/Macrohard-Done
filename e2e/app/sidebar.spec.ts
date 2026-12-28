import type { Locator, Page } from '@playwright/test';
import { test, expect } from '../support/test.ts';
import { addTask, createList, openApp, openDetails, sidebar } from '../support/app.ts';

async function createGroup(page: Page, name: string): Promise<void> {
  await sidebar(page).getByRole('button', { name: 'New group' }).click();
  const panel = page.getByRole('dialog', { name: 'New group' });
  await panel.getByRole('textbox', { name: 'Group name' }).fill(name);
  await panel.getByRole('button', { name: 'Create group' }).click();
  await expect(panel).toBeHidden();
}

async function createTags(page: Page, names: string[]): Promise<void> {
  await sidebar(page).getByRole('button', { name: 'Manage tags' }).click();
  const dialog = page.getByRole('dialog', { name: 'Manage tags' });
  for (const name of names) {
    await dialog.getByRole('button', { name: 'New tag', exact: true }).click();
    await dialog.getByPlaceholder('Enter tag name').fill(name);
    await dialog.locator('form').getByRole('button', { name: /^(Create|Save|Add)/ }).click();
    await expect(dialog.getByRole('button', { name: `Edit tag ${name}` })).toBeVisible();
  }
  await dialog.getByRole('button', { name: 'Close' }).click();
  await expect(dialog).toBeHidden();
}

const group = (page: Page, name: string) => sidebar(page).getByRole('button', { name: `Collapse group ${name}` });
const groupNames = async (page: Page) =>
  (await sidebar(page).getByRole('button', { name: /^(Collapse|Expand) group / }).all()).reduce<Promise<string[]>>(
    async (names, button) => [...(await names), ((await button.getAttribute('aria-label')) ?? '').replace(/^\w+ group /, '')], Promise.resolve([]));
const tag = (page: Page, name: string) => sidebar(page).getByRole('button', { name: `Tag ${name}`, exact: true });
const tagNames = (page: Page) => sidebar(page).getByRole('button', { name: /^Tag / }).evaluateAll((rows) => rows.map((row) => (row.getAttribute('aria-label') ?? '').replace(/^Tag /, '')));
const edge = (page: Page) => page.getByRole('separator', { name: 'Sidebar width' });
const box = async (target: Locator) => (await target.boundingBox())!;

/** Presses the mouse on one thing and takes it to another, without letting go */
async function dragOver(page: Page, from: Locator, to: Locator): Promise<void> {
  const [start, end] = [await box(from), await box(to)];
  await page.mouse.move(start.x + 60, start.y + start.height / 2);
  await page.mouse.down();
  await page.mouse.move(end.x + 60, end.y + end.height / 2, { steps: 12 });
}
/** Takes the mouse sideways from the middle of something, without letting go */
async function dragBy(page: Page, from: Locator, dx: number): Promise<void> {
  const start = await box(from);
  const [x, y] = [start.x + start.width / 2, start.y + 20];
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx, y, { steps: 12 });
}

test('a group is dragged by its heading, with its lists, and stays there', async ({ page }) => {
  await openApp(page);
  await createList(page, 'Loose');
  for (const name of ['Home', 'Work', 'Club']) await createGroup(page, name);
  await sidebar(page).getByRole('button', { name: 'Group actions for Club' }).locator('xpath=ancestor::div[contains(@class,"group/head")]').hover();
  await sidebar(page).getByRole('button', { name: 'Add list to group' }).last().click();
  const panel = page.getByRole('dialog', { name: 'New list' });
  await panel.getByRole('textbox', { name: 'List name' }).fill('Matches');
  await panel.getByRole('button', { name: 'Create list' }).click();
  await expect(panel).toBeHidden();

  await dragOver(page, group(page, 'Club'), group(page, 'Home'));
  await page.mouse.up();
  await expect.poll(() => groupNames(page)).toEqual(['Club', 'Home', 'Work']);
  await expect(group(page, 'Club')).toHaveAttribute('aria-expanded', 'true'); // letting go is not a click
  await expect.poll(async () => {
    const [club, matches, home] = [await box(group(page, 'Club')), await box(sidebar(page).getByRole('button', { name: 'Matches', exact: true })), await box(group(page, 'Home'))];
    return club.y < matches.y && matches.y < home.y;
  }).toBe(true);
  await page.reload();
  await expect.poll(() => groupNames(page)).toEqual(['Club', 'Home', 'Work']);
});

test('a list can still be dragged into a group, and a group moved with its menu', async ({ page }) => {
  await openApp(page);
  await createList(page, 'Loose');
  await createGroup(page, 'Home');
  await createGroup(page, 'Work');
  await dragOver(page, sidebar(page).getByRole('button', { name: 'Loose', exact: true }), group(page, 'Work'));
  await page.mouse.up();
  await expect.poll(async () => (await box(sidebar(page).getByRole('button', { name: 'Loose', exact: true }))).y > (await box(group(page, 'Work'))).y).toBe(true);

  await group(page, 'Work').hover();
  await sidebar(page).getByRole('button', { name: 'Group actions for Work' }).click();
  await expect(sidebar(page).getByRole('button', { name: 'Move down' })).toBeDisabled();
  await sidebar(page).getByRole('button', { name: 'Move up' }).click();
  await expect.poll(() => groupNames(page)).toEqual(['Work', 'Home']);
});

test('tags are dragged into order; Escape puts one back', async ({ page }) => {
  await openApp(page, '#/tasks');
  await createTags(page, ['aaa', 'bbb', 'ccc']);
  const start = await tagNames(page);
  await dragOver(page, tag(page, 'ccc'), tag(page, 'aaa'));
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await expect.poll(() => tagNames(page)).toEqual(start);

  await dragOver(page, tag(page, 'ccc'), tag(page, 'aaa'));
  await page.mouse.up();
  const moved = start.filter((name) => name !== 'ccc');
  moved.splice(start.indexOf('aaa'), 0, 'ccc');
  await expect.poll(() => tagNames(page)).toEqual(moved);
  await expect(page).toHaveURL(/#\/tasks$/); // letting go does not open the tag

  // The same without a mouse
  await sidebar(page).getByRole('button', { name: 'Manage tags' }).click();
  const down = page.getByRole('button', { name: 'Move tag ccc down' });
  await down.press('Enter');
  await expect(down).toBeFocused(); // so the next press goes on moving the same tag
  await down.press('Enter');
  await expect(down).toHaveAttribute('aria-disabled', 'true');
  await page.getByRole('dialog', { name: 'Manage tags' }).getByRole('button', { name: 'Close' }).click();
  await expect.poll(() => tagNames(page)).toEqual(start);
});

test('a tag dragged past the first five stays in sight, and "Show more" stays open when the sidebar is collapsed and back', async ({ page }) => {
  await openApp(page, '#/tasks');
  await createTags(page, ['aa', 'bb', 'cc', 'dd', 'ee', 'ff', 'gg']);
  await sidebar(page).getByRole('button', { name: /^Show \d+ more tags?$/ }).click();
  const last = (await tagNames(page)).at(-1)!;
  await tag(page, last).click(); // the open tag is always listed
  await sidebar(page).getByRole('button', { name: 'Show fewer tags' }).click();
  await expect.poll(async () => (await tagNames(page)).length).toBe(6);

  const [first] = await tagNames(page);
  await dragOver(page, tag(page, first), tag(page, last));
  await page.mouse.up();
  await expect.poll(async () => (await tagNames(page)).at(-1)).toBe(first);

  await page.getByRole('button', { name: 'Collapse sidebar' }).click();
  await expect(tag(page, first)).toHaveCount(0);
  await page.getByRole('button', { name: 'Expand sidebar' }).click();
  await expect(tag(page, first)).toBeVisible();
});

test('the edge makes the sidebar wider, stops at its limit and is remembered', async ({ page }) => {
  await openApp(page, '#/tasks');
  await dragBy(page, edge(page), 50);
  await page.mouse.up();
  await expect.poll(async () => (await box(sidebar(page))).width).toBe(310);
  await expect.poll(async () => (await box(page.getByRole('main'))).x).toBe(310);

  await dragBy(page, edge(page), -60);
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await expect.poll(async () => (await box(sidebar(page))).width).toBe(310);

  await dragBy(page, edge(page), 400);
  await page.mouse.up();
  await expect.poll(async () => (await box(sidebar(page))).width).toBe(340);
  await page.reload();
  await expect.poll(async () => (await box(sidebar(page))).width).toBe(340);

  await edge(page).press('ArrowLeft');
  await expect.poll(async () => (await box(sidebar(page))).width).toBe(324);
  await edge(page).dblclick();
  await expect.poll(async () => (await box(sidebar(page))).width).toBe(260);
});

test('the grip takes the sidebar to the other side, and the details open across from it', async ({ page }) => {
  await openApp(page, '#/tasks');
  await addTask(page, 'Water the plants');
  const grip = (side: string) => page.getByRole('button', { name: `Move sidebar to the ${side}` });

  // It stops at the window's edge, however far the pointer goes
  await dragBy(page, grip('right'), 1050);
  await expect.poll(async () => (await box(sidebar(page))).x).toBe(1280 - 260);
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await expect.poll(async () => (await box(sidebar(page))).x).toBe(0);

  // Not far enough: it goes back
  await dragBy(page, grip('right'), 150);
  await expect.poll(async () => (await box(sidebar(page))).x).toBe(150);
  await page.mouse.up();
  await expect.poll(async () => (await box(sidebar(page))).x).toBe(0);

  await dragBy(page, grip('right'), 700);
  await expect(page.locator('[data-sidebar-target=right]')).toBeVisible();
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await expect.poll(async () => (await box(sidebar(page))).x).toBe(0);

  await dragBy(page, grip('right'), 700);
  await page.mouse.up();
  await expect(page.locator('[data-sidebar-target]')).toHaveCount(0);
  await expect.poll(async () => (await box(sidebar(page))).x).toBe(1280 - 260);

  const panel = await openDetails(page, 'Water the plants');
  await expect.poll(async () => (await box(panel)).x).toBe(0);
  await expect.poll(async () => { const main = await box(page.getByRole('main')); return [main.x, main.x + main.width]; }).toEqual([360, 1280 - 260]);
  await page.reload();
  await expect.poll(async () => (await box(sidebar(page))).x).toBe(1280 - 260);

  // On this side the edge is on the left: dragging it left makes the sidebar wider
  await dragBy(page, edge(page), -40);
  await page.mouse.up();
  await expect.poll(async () => (await box(sidebar(page))).width).toBe(300);
  await grip('left').press('Enter');
  await expect.poll(async () => (await box(sidebar(page))).x).toBe(0);
});

test('a window that gets too small ends a drag of the sidebar and puts it back', async ({ page }) => {
  for (const [target, dx] of [[page.getByRole('button', { name: 'Move sidebar to the right' }), 300], [edge(page), 40]] as const) {
    await page.setViewportSize({ width: 1280, height: 720 });
    await openApp(page, '#/tasks');
    await dragBy(page, target, dx);
    await page.setViewportSize({ width: 900, height: 720 });
    await expect.poll(async () => { const { x, width } = await box(sidebar(page)); return [x, width]; }).toEqual([0, 64]);
    await page.mouse.up();
    await page.setViewportSize({ width: 1280, height: 720 });
    await expect.poll(async () => { const { x, width } = await box(sidebar(page)); return [x, width]; }).toEqual([0, 260]);
  }
});

test('an open group with many lists passes the next group after a short drag', async ({ page }) => {
  await openApp(page);
  await createList(page, 'Loose');
  await createGroup(page, 'Big');
  await createGroup(page, 'Small');
  for (const name of ['One', 'Two', 'Three', 'Four']) {
    await createList(page, name);
    await dragOver(page, sidebar(page).getByRole('button', { name, exact: true }), group(page, 'Big'));
    await page.mouse.up();
    await expect.poll(async () => (await box(sidebar(page).getByRole('button', { name, exact: true }))).y > (await box(group(page, 'Big'))).y).toBe(true);
  }
  const start = await box(group(page, 'Big'));
  await page.mouse.move(start.x + 60, start.y + 10);
  await page.mouse.down();
  await page.mouse.move(start.x + 60, start.y + 45, { steps: 8 }); // far less than the group is tall
  await page.mouse.up();
  await expect.poll(() => groupNames(page)).toEqual(['Small', 'Big']);
});

test('moving a group with its menu keeps the keyboard on that group', async ({ page }) => {
  await openApp(page);
  await createList(page, 'Loose');
  for (const name of ['Home', 'Work', 'Club']) await createGroup(page, name);
  const actions = sidebar(page).getByRole('button', { name: 'Group actions for Home' });
  await actions.press('Enter');
  await sidebar(page).getByRole('button', { name: 'Move down' }).press('Enter');
  await expect(actions).toBeFocused();
  await expect.poll(() => groupNames(page)).toEqual(['Work', 'Home', 'Club']);
});

test('another window that moves the sidebar during a drag here ends the drag', async ({ page, context }) => {
  await openApp(page, '#/tasks');
  const other = await context.newPage();
  await other.goto(page.url());
  await dragBy(page, page.getByRole('button', { name: 'Move sidebar to the right' }), 200);
  await other.getByRole('button', { name: 'Move sidebar to the right' }).press('Enter');
  await expect.poll(async () => (await box(sidebar(page))).x).toBe(1280 - 260);
  await page.mouse.up();
  await expect.poll(async () => (await box(sidebar(page))).x).toBe(1280 - 260);

  await dragBy(page, edge(page), -40);
  await other.getByRole('button', { name: 'Move sidebar to the left' }).press('Enter');
  await expect.poll(async () => { const { x, width } = await box(sidebar(page)); return [x, width]; }).toEqual([0, 260]);
  await page.mouse.up();
  await expect.poll(async () => (await box(sidebar(page))).width).toBe(260);
});

test('with the sidebar on the right, the profile menu of the icon-only sidebar stays in the window', async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 800 });
  await openApp(page, '#/settings');
  await page.getByRole('radiogroup', { name: 'Sidebar' }).getByRole('radio', { name: /^Right/ }).click();
  const badge = sidebar(page).getByRole('button', { name: /^Profile: / });
  await badge.click();
  const menu = await box(page.getByRole('group', { name: 'Profiles' }));
  expect(menu.x).toBeGreaterThanOrEqual(0);
  expect(menu.x + menu.width).toBeLessThanOrEqual((await box(badge)).x); // beside the badge, not over it
});

test('a small window keeps its panels on the right, where the side choice does not apply', async ({ page }) => {
  await openApp(page, '#/tasks');
  await page.getByRole('button', { name: 'Move sidebar to the right' }).click();
  const heading = page.getByRole('dialog', { name: 'New list' }).getByRole('heading', { name: 'New list' });
  await sidebar(page).getByRole('button', { name: 'New list' }).click();
  await expect.poll(async () => (await box(heading)).x).toBeLessThan(384); // across from the sidebar
  await page.setViewportSize({ width: 660, height: 800 });
  await expect.poll(async () => (await box(heading)).x).toBeGreaterThan(660 - 384);
});

test('Settings moves the icon-only sidebar of a smaller window too', async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 800 });
  await openApp(page, '#/settings');
  await page.getByRole('radiogroup', { name: 'Sidebar' }).getByRole('radio', { name: /^Right/ }).click();
  await expect.poll(async () => (await box(sidebar(page))).x).toBe(900 - 64);
  await expect(edge(page)).toHaveCount(0);
  await page.goto('./#/tasks');
  await addTask(page, 'Water the plants');
  await page.getByText('Water the plants', { exact: true }).first().click();
  await expect.poll(async () => (await box(page.getByLabel('Task details', { exact: true }).getByRole('textbox', { name: 'Task title' }))).x).toBeLessThan(400);
});

test.describe('by touch', () => {
  test.use({ hasTouch: true });

  test('the grip and the edge follow a finger', async ({ page }) => {
    await openApp(page, '#/tasks');
    const client = await page.context().newCDPSession(page);
    const swipe = async (from: Locator, dx: number) => {
      const start = await box(from);
      const [x, y] = [start.x + start.width / 2, start.y + 20];
      await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
      for (let step = 1; step <= 10; step += 1) await client.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x + (dx * step) / 10, y }] });
      await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    };
    await swipe(edge(page), 40);
    await expect.poll(async () => (await box(sidebar(page))).width).toBe(300);
    await swipe(page.getByRole('button', { name: 'Move sidebar to the right' }), 700);
    await expect.poll(async () => (await box(sidebar(page))).x).toBe(1280 - 300);

    // The system takes the finger away in the middle of a drag: nothing moves, and the next key press counts
    const grip = page.getByRole('button', { name: 'Move sidebar to the left' });
    const { x, y } = await box(grip);
    await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: x + 20, y: y + 20 }] });
    await client.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x - 100, y: y + 20 }] });
    await expect.poll(async () => (await box(sidebar(page))).x).toBeLessThan(1280 - 300);
    await client.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] });
    await expect.poll(async () => (await box(sidebar(page))).x).toBe(1280 - 300);
    await grip.press('Enter');
    await expect.poll(async () => (await box(sidebar(page))).x).toBe(0);
  });
});
