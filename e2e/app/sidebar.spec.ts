import type { Locator, Page } from '@playwright/test';
import { test, expect } from '../support/test.ts';
import { addTask, createList, details, openApp, openDetails, sidebar } from '../support/app.ts';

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
    await dialog.getByPlaceholder('Enter tag name').press('Enter');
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

/**
 * Lets go of the mouse, and waits until the drag library is done with the drag. For 50 ms after it, the library swallows
 * every click, and then takes that away again, also from a drag that has begun by then. No hand is that fast; a test is.
 */
async function letGo(page: Page): Promise<void> {
  await page.mouse.up();
  await page.evaluate(() => new Promise((done) => setTimeout(done, 80)));
}

test('a group shows without any list, also after its last list was deleted', async ({ page }) => {
  await openApp(page);
  const hint = sidebar(page).getByText('No lists yet.');
  await expect(hint).toBeVisible();
  await createGroup(page, 'Home');
  await expect(group(page, 'Home')).toBeVisible();
  await expect(hint).toHaveCount(0);

  await createList(page, 'Loose');
  await sidebar(page).getByRole('button', { name: 'Loose', exact: true }).click({ button: 'right' });
  await page.getByRole('button', { name: 'Remove list' }).click();
  await expect(sidebar(page).getByRole('button', { name: 'Loose', exact: true })).toHaveCount(0);
  await expect(group(page, 'Home')).toBeVisible();
});

test('two windows that change lists at the same moment keep both changes', async ({ page, context }) => {
  await openApp(page);
  await createList(page, 'Shopping');
  const other = await context.newPage();
  await other.goto(page.url());
  await expect(sidebar(other).getByRole('button', { name: 'Shopping', exact: true })).toBeVisible();

  await sidebar(other).getByRole('button', { name: 'New list' }).click();
  await other.getByRole('dialog', { name: 'New list' }).getByRole('textbox', { name: 'List name' }).fill('Work');
  await sidebar(page).getByRole('button', { name: 'Shopping', exact: true }).click({ button: 'right' });
  await page.getByRole('button', { name: 'Edit list' }).click();
  const name = page.getByRole('textbox', { name: 'List name' });
  await Promise.all([name.fill('Groceries'), other.getByRole('dialog', { name: 'New list' }).getByRole('button', { name: 'Create list' }).click()]);

  for (const window of [page, other]) {
    for (const list of ['Groceries', 'Work']) await expect(sidebar(window).getByRole('button', { name: list, exact: true })).toBeVisible();
  }
  await page.waitForTimeout(1000); // longer than a save waits
  await other.reload();
  for (const list of ['Groceries', 'Work']) await expect(sidebar(other).getByRole('button', { name: list, exact: true })).toBeVisible();
});

test('panels opened from the sidebar lie over the open task details, on either side', async ({ page }) => {
  await openApp(page, '#/tasks');
  await createList(page, 'Shopping');
  await createGroup(page, 'Home');
  await addTask(page, 'Water the plants');
  await openDetails(page, 'Water the plants');
  const heading = sidebar(page).getByRole('button', { name: 'Group actions for Home' }).locator('xpath=ancestor::div[contains(@class,"group/head")]');

  // Filling a field works under another panel too, but a click does not: it lands on whatever lies on top
  for (const [side, list, inGroup] of [['left', 'Groceries', 'Repairs'], ['right', 'Errands', 'Cleaning']]) {
    if (side === 'right') await page.getByRole('button', { name: 'Move sidebar to the right' }).press('Enter');
    await expect.poll(async () => (await box(sidebar(page))).x).toBe(side === 'left' ? 0 : 1280 - 260);

    await heading.hover();
    await sidebar(page).getByRole('button', { name: 'Add list to group' }).click();
    const add = page.getByRole('dialog', { name: 'New list' });
    await add.getByRole('textbox', { name: 'List name' }).click();
    await page.keyboard.type(inGroup);
    await add.getByRole('button', { name: 'Create list' }).click();
    await expect(add).toBeHidden();

    // A list outside any group, then one inside a group
    for (const [from, to] of [[side === 'left' ? 'Shopping' : 'Groceries', list], [inGroup, `${inGroup} 2`]]) {
      await sidebar(page).getByRole('button', { name: from, exact: true }).click({ button: 'right' });
      await page.getByRole('button', { name: 'Edit list' }).click();
      const edit = page.getByRole('dialog', { name: 'Edit list' });
      await edit.getByRole('textbox', { name: 'List name' }).click({ clickCount: 3 });
      await page.keyboard.type(to);
      await edit.getByRole('button', { name: 'Done' }).click();
      await expect(edit).toBeHidden();
      await expect(sidebar(page).getByRole('button', { name: to, exact: true })).toBeVisible();
    }

    await heading.hover();
    await sidebar(page).getByRole('button', { name: 'Group actions for Home' }).click();
    await sidebar(page).getByRole('button', { name: 'Edit', exact: true }).click();
    const editGroup = page.getByRole('dialog', { name: 'Edit group' });
    await editGroup.getByRole('button', { name: 'Close' }).click();
    await expect(editGroup).toBeHidden();
    await expect(sidebar(page).getByRole('button', { name: 'Group actions for Home' })).toBeFocused();
  }
  await expect(details(page)).toBeVisible(); // still open behind them
});

test('a double-click on a button that opens a list or group panel leaves the panel open; one click beside it closes it', async ({ page }) => {
  await openApp(page);
  await createList(page, 'Work');
  await createGroup(page, 'Home');
  const openers: [string, () => Promise<Locator>][] = [
    ['New list', async () => sidebar(page).getByRole('button', { name: 'New list' })],
    ['New group', async () => sidebar(page).getByRole('button', { name: 'New group' })],
    ['Edit list', async () => {
      await sidebar(page).getByRole('button', { name: 'Work', exact: true }).click({ button: 'right' });
      return page.getByRole('button', { name: 'Edit list' });
    }],
    ['Edit group', async () => {
      await sidebar(page).getByRole('button', { name: 'Group actions for Home' }).press('Enter');
      return sidebar(page).getByRole('button', { name: 'Edit', exact: true });
    }],
  ];
  for (const [title, opener] of openers) {
    const panel = page.getByRole('dialog', { name: title });
    await (await opener()).dblclick({ delay: 40 });
    await page.waitForTimeout(300); // long enough for a panel that closes again to be gone
    await expect(panel).toBeVisible();
    await page.mouse.click(400, 300);
    await expect(panel).toBeHidden();
  }
});

test('closing the menu of a list, or the panel opened from it, puts the keyboard back on the button', async ({ page }) => {
  await openApp(page);
  await createList(page, 'Work');
  const more = sidebar(page).getByRole('button', { name: 'More actions for Work' });
  const editList = page.getByRole('button', { name: 'Edit list' });

  await more.press('Enter');
  await editList.focus();
  await page.keyboard.press('Escape');
  await expect(editList).toBeHidden();
  await expect(more).toBeFocused();

  await more.press('Enter');
  await editList.press('Enter');
  await expect(page.getByRole('dialog', { name: 'Edit list' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Edit list' })).toBeHidden();
  await expect(more).toBeFocused();

  // Enter held down a little too long does the item's work once, and does not open the menu again
  await createList(page, 'Garden');
  await more.press('Enter');
  await page.getByRole('button', { name: 'Move down' }).focus();
  for (let i = 0; i < 4; i++) await page.keyboard.down('Enter');
  await page.keyboard.up('Enter');
  await expect(editList).toBeHidden();
  await expect(more).toBeFocused();
  await expect.poll(async () => (await box(more)).y > (await box(sidebar(page).getByRole('button', { name: 'More actions for Garden' }))).y).toBe(true);

  // A click somewhere else closes the menu too, and the focus goes where the click went
  await sidebar(page).getByRole('button', { name: 'Work', exact: true }).click({ button: 'right' });
  await expect(editList).toBeVisible();
  await page.getByRole('button', { name: 'Settings', exact: true }).focus();
  await page.getByRole('main').click({ position: { x: 300, y: 20 } });
  await expect(editList).toBeHidden();
  await expect(more).not.toBeFocused();
});

test('an open list panel closes, and says why, when its list is deleted in another window', async ({ page, context }) => {
  await openApp(page);
  for (const name of ['Work', 'Shopping', 'Garden']) await createList(page, name);
  const other = await context.newPage();
  await other.goto(page.url());
  const panel = page.getByRole('dialog', { name: 'Edit list' });
  const openers = {
    Shopping: async () => {
      await sidebar(page).getByRole('button', { name: 'Shopping', exact: true }).click({ button: 'right' });
      await page.getByRole('button', { name: 'Edit list' }).click();
    },
    // From the list's own page, which closes as well
    Garden: async () => {
      await sidebar(page).getByRole('button', { name: 'Garden', exact: true }).click();
      await page.getByRole('main').getByRole('button', { name: 'Edit list Garden' }).click();
    },
    // The last list there is: the sidebar then shows "No lists yet"
    Work: async () => {
      await sidebar(page).getByRole('button', { name: 'Work', exact: true }).click({ button: 'right' });
      await page.getByRole('button', { name: 'Edit list' }).click();
    },
  };
  for (const [name, open] of Object.entries(openers)) {
    await open();
    await expect(panel).toBeVisible();
    await sidebar(other).getByRole('button', { name, exact: true }).click({ button: 'right' });
    await other.getByRole('button', { name: 'Remove list' }).click();
    await expect(panel).toBeHidden();
    await expect(page.getByText(`"${name}" no longer exists`)).toHaveCount(1);
    await expect(sidebar(page).getByRole('button', { name, exact: true })).toHaveCount(0);
  }

  // Removing it in the panel itself needs no such message
  await createList(page, 'Club');
  await sidebar(page).getByRole('button', { name: 'Club', exact: true }).click({ button: 'right' });
  await page.getByRole('button', { name: 'Edit list' }).click();
  await panel.getByRole('button', { name: 'Remove' }).click();
  await expect(panel).toBeHidden();
  await expect(page.getByText('"Club" was removed')).toBeVisible();
  await expect(page.getByText('"Club" no longer exists')).toHaveCount(0);
});

/** Longer than an open panel (half a second) and then the app (a third) wait before they save */
const SAVED = 1200;

/** The ways to open a panel that changes a list or a group, by the name it has at that moment */
const editPanels: { what: string; field: string; open: (page: Page, name: string) => Promise<Locator> }[] = [
  {
    what: 'a list, from the sidebar', field: 'List name', open: async (page, name) => {
      await sidebar(page).getByRole('button', { name, exact: true }).click({ button: 'right' });
      await page.getByRole('button', { name: 'Edit list', exact: true }).click();
      return page.getByRole('dialog', { name: 'Edit list' });
    },
  },
  {
    what: 'a list, from its page', field: 'List name', open: async (page, name) => {
      await sidebar(page).getByRole('button', { name, exact: true }).click();
      await page.getByRole('main').getByRole('button', { name: `Edit list ${name}` }).click();
      return page.getByRole('dialog', { name: 'Edit list' });
    },
  },
  {
    what: 'a group', field: 'Group name', open: async (page, name) => {
      await sidebar(page).getByRole('button', { name: `Group actions for ${name}` }).press('Enter');
      await sidebar(page).getByRole('button', { name: 'Edit', exact: true }).click();
      return page.getByRole('dialog', { name: 'Edit group' });
    },
  },
];

for (const { what, field, open } of editPanels) {
  const create = (page: Page, name: string) => (field === 'Group name' ? createGroup(page, name) : createList(page, name));
  const inSidebar = (page: Page, name: string) => (field === 'Group name' ? group(page, name) : sidebar(page).getByRole('button', { name, exact: true }));

  test(`the panel for ${what} keeps a rename from another window when something else is changed in it`, async ({ page, context }) => {
    await openApp(page);
    await create(page, 'Shop');
    await page.waitForTimeout(SAVED);
    const other = await context.newPage();
    await other.goto(page.url());
    const here = await open(page, 'Shop');
    const there = await open(other, 'Shop');

    await there.getByRole('textbox', { name: field }).fill('Groceries');
    await expect(inSidebar(page, 'Groceries')).toHaveCount(1);
    await expect(here.getByRole('textbox', { name: field })).toHaveValue('Groceries'); // the open panel follows

    if (field === 'Group name') await here.locator('label').filter({ has: page.getByRole('checkbox') }).click();
    else await here.getByRole('radio').nth(3).click();
    await page.waitForTimeout(SAVED);
    await page.keyboard.press('Escape');
    await expect(here).toBeHidden();
    for (const window of [page, other]) await expect(inSidebar(window, 'Groceries')).toHaveCount(1);
    await page.reload();
    await expect(inSidebar(page, 'Groceries')).toHaveCount(1);
  });

  test(`the panel for ${what} saves a name that is changed back, and does not disturb typing`, async ({ page }) => {
    await openApp(page);
    await create(page, 'Work');
    const panel = await open(page, 'Work');
    const name = panel.getByRole('textbox', { name: field });
    await name.fill('Works');
    await expect(inSidebar(page, 'Works')).toHaveCount(1);
    await name.fill('Work');
    await expect(inSidebar(page, 'Work')).toHaveCount(1);

    // A pause after a space: the save leaves the space out, the field keeps it
    await name.press('End');
    await page.keyboard.type(' at');
    await page.keyboard.type(' ');
    await page.waitForTimeout(SAVED);
    await expect(name).toHaveValue('Work at ');
    await page.keyboard.type('home');
    await page.keyboard.press('Escape'); // closing saves what was typed a moment ago
    await expect(panel).toBeHidden();
    await expect(inSidebar(page, 'Work at home')).toHaveCount(1);

    // A list or group always has a name: an emptied field changes nothing
    const again = await open(page, 'Work at home');
    await again.getByRole('textbox', { name: field }).fill('');
    await page.waitForTimeout(SAVED);
    await expect(again.getByText('Saved')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(inSidebar(page, 'Work at home')).toHaveCount(1);
  });
}

test('an emoji in the name of a list shows as its icon, and is neither doubled nor lost when the list is edited', async ({ page, context }) => {
  await openApp(page);
  for (const name of ['Shop', 'Party', 'Only']) await createList(page, name);
  await page.waitForTimeout(SAVED);
  // As in an import: the emoji is part of the name
  await page.goto('./changelog.md'); // the same storage, without the app that would save over it
  await page.evaluate(() => {
    const data = JSON.parse(localStorage.getItem('todo-clone-data')!);
    const names: Record<string, string> = { Shop: '🛒 Shop', Party: '🎉 Party', Only: '🌍' };
    for (const list of data.lists) if (names[list.name]) Object.assign(list, { name: names[list.name], emoji: '' });
    localStorage.setItem('todo-clone-data', JSON.stringify(data));
  });
  const stored = () => page.evaluate(() => JSON.parse(localStorage.getItem('todo-clone-data')!).lists.filter((list: { isSystem: boolean }) => !list.isSystem).map((list: { name: string; emoji?: string }) => `${list.emoji ?? ''}|${list.name}`));
  await openApp(page);
  await expect.poll(stored).toEqual(['|🛒 Shop', '|🎉 Party', '|🌍']);

  const edit = async (index: number, window = page) => {
    await sidebar(window).getByRole('button', { name: /^More actions for/ }).nth(index).press('Enter');
    await window.getByRole('button', { name: 'Edit list', exact: true }).click();
    return window.getByRole('dialog', { name: 'Edit list' });
  };
  // Only the color is changed: the emoji becomes the icon, unless the name would be empty without it
  for (const index of [0, 2]) {
    const panel = await edit(index);
    await panel.getByRole('radio').nth(3).click();
    await page.keyboard.press('Escape');
    await expect(panel).toBeHidden();
  }
  await expect.poll(stored).toEqual(['🛒|Shop', '|🎉 Party', '|🌍']);

  // A name that starts with an emoji, beside an icon: without the icon, that emoji takes its place
  const panel = await edit(0);
  const name = panel.getByRole('textbox', { name: 'List name' });
  await name.fill('🏠 Shop');
  await panel.getByRole('button', { name: 'Change icon' }).click();
  await panel.getByRole('button', { name: 'None', exact: true }).click();
  await expect(name).toHaveValue('Shop');
  await expect(panel.getByRole('button', { name: 'Change icon' })).toHaveText('🏠');
  await panel.getByRole('button', { name: 'Done' }).click();
  await expect.poll(stored).toEqual(['🏠|Shop', '|🎉 Party', '|🌍']);

  // The emoji that is the whole name can't be removed. The try is over then: it does not undo an icon from another window.
  const only = await edit(2);
  const icon = only.getByRole('button', { name: /^(Change|Choose an) icon$/ });
  const setNone = async () => {
    await icon.click();
    await only.getByRole('button', { name: 'None', exact: true }).click();
  };
  await setNone();
  await page.waitForTimeout(SAVED);
  await expect(icon).toHaveText('🌍');
  const other = await context.newPage();
  await other.goto(page.url());
  const there = await edit(2, other);
  await there.getByRole('button', { name: 'Change icon' }).click();
  await there.getByRole('button', { name: '🏠', exact: true }).click();
  await expect(icon).toHaveText('🏠');
  await page.waitForTimeout(SAVED);
  await expect.poll(stored).toEqual(['🏠|Shop', '|🎉 Party', '🏠|🌍']);
  await setNone();
  await expect.poll(stored).toEqual(['🏠|Shop', '|🎉 Party', '|🌍']);
  await other.close();

  // The name that was only an emoji gets words: the emoji stays, as the icon
  await only.getByRole('textbox', { name: 'List name' }).fill('Earth');
  await only.getByRole('button', { name: 'Done' }).click();
  await expect.poll(stored).toEqual(['🏠|Shop', '|🎉 Party', '🌍|Earth']);
});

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
  await letGo(page);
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
  await letGo(page);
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
  await letGo(page);
  await expect.poll(() => tagNames(page)).toEqual(start);

  await dragOver(page, tag(page, 'ccc'), tag(page, 'aaa'));
  await letGo(page);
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
  await letGo(page);
  await expect.poll(async () => (await tagNames(page)).at(-1)).toBe(first);

  await page.getByRole('button', { name: 'Collapse sidebar' }).click();
  await expect(tag(page, first)).toHaveCount(0);
  await page.getByRole('button', { name: 'Expand sidebar' }).click();
  await expect(tag(page, first)).toBeVisible();
});

test('the edge makes the sidebar wider, stops at its limit and is remembered', async ({ page }) => {
  await openApp(page, '#/tasks');
  await dragBy(page, edge(page), 50);
  await letGo(page);
  await expect.poll(async () => (await box(sidebar(page))).width).toBe(310);
  await expect.poll(async () => (await box(page.getByRole('main'))).x).toBe(310);

  await dragBy(page, edge(page), -60);
  await page.keyboard.press('Escape');
  await letGo(page);
  await expect.poll(async () => (await box(sidebar(page))).width).toBe(310);

  await dragBy(page, edge(page), 400);
  await letGo(page);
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
  await letGo(page);
  await expect.poll(async () => (await box(sidebar(page))).x).toBe(0);

  // Not far enough: it goes back
  await dragBy(page, grip('right'), 150);
  await expect.poll(async () => (await box(sidebar(page))).x).toBe(150);
  await letGo(page);
  await expect.poll(async () => (await box(sidebar(page))).x).toBe(0);

  await dragBy(page, grip('right'), 700);
  await expect(page.locator('[data-sidebar-target=right]')).toBeVisible();
  await page.keyboard.press('Escape');
  await letGo(page);
  await expect.poll(async () => (await box(sidebar(page))).x).toBe(0);

  await dragBy(page, grip('right'), 700);
  await letGo(page);
  await expect(page.locator('[data-sidebar-target]')).toHaveCount(0);
  await expect.poll(async () => (await box(sidebar(page))).x).toBe(1280 - 260);

  const panel = await openDetails(page, 'Water the plants');
  await expect.poll(async () => (await box(panel)).x).toBe(0);
  await expect.poll(async () => { const main = await box(page.getByRole('main')); return [main.x, main.x + main.width]; }).toEqual([360, 1280 - 260]);
  await page.reload();
  await expect.poll(async () => (await box(sidebar(page))).x).toBe(1280 - 260);

  // On this side the edge is on the left: dragging it left makes the sidebar wider
  await dragBy(page, edge(page), -40);
  await letGo(page);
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
    await letGo(page);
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
    await letGo(page);
    await expect.poll(async () => (await box(sidebar(page).getByRole('button', { name, exact: true }))).y > (await box(group(page, 'Big'))).y).toBe(true);
  }
  const start = await box(group(page, 'Big'));
  await page.mouse.move(start.x + 60, start.y + 10);
  await page.mouse.down();
  await page.mouse.move(start.x + 60, start.y + 45, { steps: 8 }); // far less than the group is tall
  await letGo(page);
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
  await letGo(page);
  await expect.poll(async () => (await box(sidebar(page))).x).toBe(1280 - 260);

  await dragBy(page, edge(page), -40);
  await other.getByRole('button', { name: 'Move sidebar to the left' }).press('Enter');
  await expect.poll(async () => { const { x, width } = await box(sidebar(page)); return [x, width]; }).toEqual([0, 260]);
  await letGo(page);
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

  test('a slow tap opens a list or tag and folds a group; holding and moving still drags', async ({ page }) => {
    await openApp(page, '#/tasks');
    await createList(page, 'Loose');
    await createGroup(page, 'Home');
    await createTags(page, ['aaa', 'bbb']);
    const client = await page.context().newCDPSession(page);
    const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', x = 0, y = 0) =>
      client.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
    const hold = async (target: Locator, ms: number) => {
      const { x, y, height } = await box(target);
      await touch('touchStart', x + 60, y + height / 2);
      await page.waitForTimeout(ms);
      return { x: x + 60, y: y + height / 2 };
    };
    const list = sidebar(page).getByRole('button', { name: 'Loose', exact: true });

    for (const ms of [350, 60]) { // slow, and a normal tap
      await page.goto('./#/tasks');
      await hold(list, ms);
      await touch('touchEnd');
      await expect(page).toHaveURL(/#\/list\//);
      await hold(tag(page, 'bbb'), ms);
      await touch('touchEnd');
      await expect(page).toHaveURL(/#\/tag\//);
      await expect(group(page, 'Home')).toHaveAttribute('aria-expanded', 'true');
      await hold(group(page, 'Home'), ms);
      await touch('touchEnd');
      const closed = sidebar(page).getByRole('button', { name: 'Expand group Home' });
      await expect(closed).toBeVisible();
      await page.waitForTimeout(200); // no second click opens it again
      await expect(closed).toBeVisible();
      await closed.click();
    }

    // The button in the row does its own thing
    await page.goto('./#/tasks');
    const more = sidebar(page).getByRole('button', { name: 'More actions for Loose' });
    const at = await box(more);
    await touch('touchStart', at.x + at.width / 2, at.y + at.height / 2);
    await page.waitForTimeout(350);
    await touch('touchEnd');
    const menu = page.getByRole('button', { name: 'Edit list' });
    await expect(menu).toBeVisible();
    await expect(page).toHaveURL(/#\/tasks$/);
    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);

    // Held until the row's menu opens (Android does that by itself): the list does not open as well
    await hold(list, 350);
    await list.dispatchEvent('contextmenu', { clientX: 100, clientY: 300 });
    await expect(menu).toBeVisible();
    await touch('touchEnd');
    await page.waitForTimeout(200);
    await expect(page).toHaveURL(/#\/tasks$/);
    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);

    // Moved and brought back is a drag that changed its mind, not a tap
    const start = await tagNames(page);
    const from = await hold(tag(page, start[0]), 350);
    for (const dy of [10, 25, 10, 0]) await touch('touchMove', from.x, from.y + dy);
    await touch('touchEnd');
    await page.waitForTimeout(200);
    await expect(page).toHaveURL(/#\/tasks$/);
    expect(await tagNames(page)).toEqual(start);

    const below = await box(tag(page, start[1]));
    const { x, y } = await hold(tag(page, start[0]), 350);
    for (let step = 1; step <= 8; step += 1) await touch('touchMove', x, y + ((below.y + below.height / 2 - y) * step) / 8);
    await touch('touchEnd');
    await expect.poll(() => tagNames(page)).toEqual([start[1], start[0]]);
    await expect(page).toHaveURL(/#\/tasks$/);
  });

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
