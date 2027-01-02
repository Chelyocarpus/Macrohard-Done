import type { Locator } from '@playwright/test';
import { test, expect } from '../support/test.ts';
import { addTask, createList, details, goTo, message, openApp, openDetails, row, sidebar } from '../support/app.ts';

test('the first run shows the welcome card, and the example task survives a reload', async ({ page }) => {
  await openApp(page);
  const welcome = page.getByRole('region', { name: 'Welcome to Done' });
  await expect(welcome).toBeVisible();
  await welcome.getByRole('button', { name: 'Add an example task' }).click();

  await expect(row(page, 'Call Mom')).toContainText('Due Tomorrow');
  await expect(row(page, 'Call Mom').getByRole('button', { name: 'Remove importance' })).toBeVisible();
  await page.reload();
  await expect(row(page, 'Call Mom')).toBeVisible();
  await expect(welcome).toBeHidden();
});

test('the add bar reads the day, time, reminder and importance from the text', async ({ page }) => {
  await openApp(page, '#/tasks');
  await addTask(page, 'Ship invoice ! tomorrow 15:00 ~30m');

  await expect(row(page, 'Ship invoice')).toContainText('Tomorrow');
  const panel = await openDetails(page, 'Ship invoice');
  await expect(panel.getByRole('button', { name: /^Due date/ })).toContainText(/Tomorrow.*3:00\sPM/);
  await expect(panel.getByRole('button', { name: /^Reminder/ })).toContainText(/2:30\sPM/);
  await expect(panel.getByRole('button', { name: 'Remove importance' })).toBeVisible();
});

test('completing a task moves it to Completed, and Undo brings it back', async ({ page }) => {
  await openApp(page, '#/tasks');
  await addTask(page, 'Water the plants');
  await addTask(page, 'Buy stamps');
  await row(page, 'Water the plants').getByRole('button', { name: /^Complete task/ }).click();

  const done = page.getByRole('list', { name: 'Completed tasks' });
  await expect(done.getByText('Water the plants', { exact: true })).toBeVisible();
  await expect(done.getByText('Buy stamps', { exact: true })).toBeHidden();

  await message(page, 'Task completed').getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByRole('list', { name: 'Tasks', exact: true }).getByText('Water the plants', { exact: true })).toBeVisible();
  await expect(done).toBeHidden();
});

test('a removed task can be brought back with Undo', async ({ page }) => {
  await openApp(page, '#/tasks');
  await addTask(page, 'Old receipt');
  await row(page, 'Old receipt').getByRole('button', { name: 'More actions' }).click();
  await page.getByRole('button', { name: 'Remove task' }).click();
  await expect(row(page, 'Old receipt')).toBeHidden();

  await page.getByRole('status').getByRole('button', { name: 'Undo' }).click();
  await expect(row(page, 'Old receipt')).toBeVisible();
});

test('steps, notes and a new title are saved without pressing Save', async ({ page }) => {
  await openApp(page, '#/tasks');
  await addTask(page, 'Plan trip');
  let panel = await openDetails(page, 'Plan trip');

  await panel.getByRole('button', { name: 'Add step' }).click();
  await panel.getByRole('textbox', { name: 'New step' }).fill('Book train');
  await panel.getByRole('textbox', { name: 'New step' }).press('Enter');
  await panel.getByRole('checkbox', { name: 'Mark step "Book train" as done' }).click();
  await panel.getByRole('textbox', { name: /^Add a detailed description/ }).fill('Take the **early** one');
  await panel.getByRole('textbox', { name: 'Task title' }).fill('Plan spring trip');
  await expect(panel.getByText('Saved', { exact: true })).toBeVisible();

  await page.reload();
  panel = await openDetails(page, 'Plan spring trip');
  await expect(panel.getByRole('checkbox', { name: 'Mark step "Book train" as not done' })).toBeVisible();
  await expect(panel).toContainText('early');
});

test('My Day and Important show only the tasks put there', async ({ page }) => {
  await openApp(page, '#/tasks');
  await addTask(page, 'For today');
  await addTask(page, 'Matters');
  await addTask(page, 'Neither');
  await row(page, 'For today').getByRole('button', { name: 'Add to My Day' }).click();
  await row(page, 'Matters').getByRole('button', { name: 'Mark as important' }).click();

  await goTo(page, 'My Day');
  await expect(row(page, 'For today')).toBeVisible();
  await expect(row(page, 'Neither')).toBeHidden();
  await goTo(page, 'Important');
  await expect(row(page, 'Matters')).toBeVisible();
  await expect(row(page, 'For today')).toBeHidden();
});

test('a task due today is in My Day by itself, and its sun says so instead of offering to add it', async ({ page }) => {
  await openApp(page, '#/tasks');
  await addTask(page, 'Pay rent ! today');
  await goTo(page, 'My Day');
  const rent = row(page, 'Pay rent');
  await expect(rent.getByRole('button', { name: 'In My Day: due today' })).toBeVisible();
  await expect(rent.getByRole('button', { name: 'Add to My Day' })).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Suggestions' })).toHaveCount(0); // important, but already here

  // `force`: Playwright does not click a button that says it is unavailable; a person can, and is told why
  await rent.getByRole('button', { name: 'In My Day: due today' }).click({ force: true });
  await expect(message(page, 'Already in My Day')).toBeVisible();
  await expect(rent).toBeVisible();
  await message(page, 'Already in My Day').getByRole('button', { name: 'Close notification' }).click();
  await expect(message(page, 'Already in My Day')).toBeHidden();

  // The "more" menu tells the same
  await rent.getByRole('button', { name: 'More actions' }).click();
  await page.getByText('In My Day: due today', { exact: true }).click();
  await expect(message(page, 'Already in My Day')).toBeVisible();
  await expect(rent).toBeVisible();

  const panel = await openDetails(page, 'Pay rent');
  await expect(panel.getByRole('button', { name: /^My Day/ })).toContainText('Due today');
});

test('a page left open past midnight shows the new day, and saves nothing for it', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-12-27T23:58:00+01:00') });
  await openApp(page, '#/tasks');
  await addTask(page, 'First today');
  await addTask(page, 'Second tomorrow');
  await page.clock.runFor(2000);
  const saved = () => page.evaluate(() => localStorage.getItem('todo-clone-data'));
  const before = await saved();
  expect(before).toContain('Second');
  const myDay = sidebar(page).getByRole('button', { name: 'My Day, 1 open' });
  await expect(myDay).toBeVisible();
  await expect(row(page, 'First')).toContainText('Due Today');

  // A menu opened before midnight was made for the day before
  await row(page, 'First').getByRole('button', { name: 'More actions' }).click();
  await expect(page.getByText('In My Day: due today', { exact: true })).toBeVisible();
  await page.clock.runFor('02:05');

  await expect(page.getByText('In My Day: due today', { exact: true })).toBeHidden();
  await expect(row(page, 'First')).toContainText('Overdue');
  await expect(row(page, 'First').getByRole('button', { name: 'Add to My Day' })).toHaveCount(1);
  await expect(row(page, 'Second')).toContainText('Due Today');
  await expect(row(page, 'Second').getByRole('button', { name: 'In My Day: due today' })).toHaveCount(1);
  await goTo(page, 'My Day');
  await expect(row(page, 'Second')).toBeVisible();
  await expect(row(page, 'First')).toBeHidden();
  await expect(myDay).toBeVisible();
  await page.clock.runFor(5000);
  const tasksOf = (text: string | null) => JSON.parse(text ?? '{}').tasks;
  expect(tasksOf(await saved())).toEqual(tasksOf(before));
});

/** What is really seen: the element's colour over the first solid colour behind it, with every see-through layer applied */
async function contrastOnPage(target: Locator, property: 'color' | 'borderTopColor' | 'backgroundColor'): Promise<number> {
  return target.evaluate((element, prop) => {
    type Rgba = [number, number, number, number];
    const parse = (text: string): Rgba => {
      const [r, g, b, a = 1] = (text.match(/[\d.]+/g) ?? []).map(Number);
      return [r, g, b, a];
    };
    const over = (top: Rgba, under: Rgba): Rgba => [0, 1, 2].map((i) => top[i] * top[3] + under[i] * (1 - top[3])).concat(1) as Rgba;
    const layers: Rgba[] = [];
    let opacity = 1;
    for (let node: Element | null = element; node; node = node.parentElement) {
      const style = getComputedStyle(node);
      opacity *= Number(style.opacity);
      if (node === element && prop === 'backgroundColor') continue;
      // Hovered and selected rows are tinted with a gradient of one colour
      const tint = /^linear-gradient\((rgba?\([^)]*\))/.exec(style.backgroundImage);
      if (tint) layers.push(parse(tint[1]));
      layers.push(parse(style.backgroundColor));
    }
    const behind = layers.reverse().reduce<Rgba>((under, layer) => over(layer, under), [255, 255, 255, 1]);
    const own = parse(getComputedStyle(element)[prop]);
    const seen = over([own[0], own[1], own[2], own[3] * opacity], behind);
    const light = (color: Rgba) => {
      const [r, g, b] = color.slice(0, 3).map((v) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const [a, b] = [light(seen), light(behind)];
    return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
  }, property);
}

// Soft: one unreadable part does not hide the others from the report
const readable = expect.configure({ soft: true });

for (const colorScheme of ['light', 'dark'] as const) {
  test(`steps and completed tasks can be read in the ${colorScheme} theme`, async ({ page }) => {
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
    await openApp(page, '#/tasks');
    await addTask(page, 'Pack bags tomorrow');
    const panel = await openDetails(page, 'Pack bags');
    await panel.getByRole('button', { name: 'Add step' }).click();
    for (const step of ['Clothes', 'Charger']) {
      await panel.getByRole('textbox', { name: 'New step' }).fill(step);
      await panel.getByRole('textbox', { name: 'New step' }).press('Enter');
    }
    const circle = panel.getByRole('checkbox', { name: 'Mark step "Clothes" as done' });
    await page.mouse.move(0, 0);
    await readable.poll(() => contrastOnPage(circle, 'borderTopColor')).toBeGreaterThanOrEqual(3);

    // The task is selected while its details are open: the open part of the step bar must not take the row's own colour
    const openStep = row(page, 'Pack bags').getByRole('button', { name: /steps done/ }).locator('i').last();
    await readable.poll(() => contrastOnPage(openStep, 'backgroundColor')).toBeGreaterThan(1.4);

    await panel.getByRole('button', { name: 'Done', exact: true }).click();
    await readable.poll(() => contrastOnPage(row(page, 'Pack bags').getByRole('button', { name: /steps done/ }), 'color')).toBeGreaterThanOrEqual(4.5);
    await row(page, 'Pack bags').getByRole('button', { name: /^Complete task/ }).click();
    const done = page.getByRole('list', { name: 'Completed tasks' });
    await readable.poll(() => contrastOnPage(done.getByText('Pack bags', { exact: true }), 'color')).toBeGreaterThanOrEqual(4.5);
  });
}

test('a due date picked in the calendar puts the task into Planned', async ({ page }) => {
  await openApp(page, '#/tasks');
  await addTask(page, 'Dentist');
  const panel = await openDetails(page, 'Dentist');
  await panel.getByRole('button', { name: 'Due date' }).click();
  const picker = page.getByRole('dialog', { name: 'Set Due Date' });
  await picker.getByRole('button', { name: 'Tomorrow', exact: true }).click();
  await picker.getByRole('button', { name: 'Apply' }).click();
  await expect(panel.getByRole('button', { name: /^Due date/ })).toContainText('Tomorrow');
  await details(page).getByRole('button', { name: 'Done', exact: true }).click();

  await goTo(page, 'Planned');
  await expect(page.getByRole('main').getByRole('region', { name: 'Tomorrow' }).getByText('Dentist', { exact: true })).toBeVisible();
});

for (const { tile, dialog, shown } of [
  { tile: 'Due date', dialog: 'Set Due Date', shown: 'Mar 15, 2031' },
  { tile: 'Reminder', dialog: 'Set Reminder', shown: 'Mar 15, 2031, 9:00' },
]) {
  test(`a year with too many digits in "${dialog}" keeps the last real date`, async ({ page }) => {
    await openApp(page, '#/tasks');
    await addTask(page, 'Renew passport');
    const panel = await openDetails(page, 'Renew passport');
    await panel.getByRole('button', { name: tile, exact: true }).click();
    const picker = page.getByRole('dialog', { name: dialog });
    const field = picker.locator('input[type="date"]');
    // Typed key by key into month, day and year, as a person does
    await field.focus();
    await page.keyboard.type('03152031');
    await expect(field).toHaveValue('2031-03-15');
    await page.keyboard.type('0');
    await expect(field).toHaveValue('2031-03-15');
    await field.fill('203107-03-15'); // six digits, the most the field takes
    await expect(field).toHaveValue('2031-03-15');
    await picker.getByRole('button', { name: 'Apply' }).click();
    await expect(picker).toBeHidden();
    await expect(panel.getByRole('button', { name: new RegExp(`^${tile}`) })).toContainText(shown);
  });
}

test('the keyboard adds, selects, completes and undoes', async ({ page }) => {
  await openApp(page);
  await page.keyboard.press('4');
  await expect(page).toHaveURL(/#\/tasks$/);
  await page.keyboard.press('n');
  // The field has the focus some 10 ms later. A person is slower than that, a test is not
  await expect(page.getByRole('textbox', { name: 'New task name' })).toBeFocused();
  await page.keyboard.type('First');
  await page.keyboard.press('Enter');
  await expect(row(page, 'First')).toBeVisible();
  await page.keyboard.press('Escape');
  await page.keyboard.press('ArrowDown');
  await expect(row(page, 'First')).toBeFocused();
  await page.keyboard.press('Space');
  await expect(page.getByRole('list', { name: 'Completed tasks' }).getByText('First', { exact: true })).toBeVisible();
  await page.keyboard.press('ControlOrMeta+z');
  await expect(page.getByRole('list', { name: 'Tasks', exact: true }).getByText('First', { exact: true })).toBeVisible();
});

test('every click on a task opens or closes its details, also fast clicks on the title', async ({ page }) => {
  await openApp(page, '#/tasks');
  await addTask(page, 'Water the plants');
  const title = row(page, 'Water the plants').getByText('Water the plants', { exact: true });
  const selectedText = () => page.evaluate(() => window.getSelection()?.toString() ?? '');

  // Two and three clicks in a row are what a browser uses to select a word or a line
  await title.click({ clickCount: 3 });
  await expect(details(page)).toBeVisible();
  expect(await selectedText()).toBe('');
  await title.dblclick();
  await expect(details(page)).toBeVisible();
  await title.click();
  await expect(details(page)).toBeHidden();
  expect(await selectedText()).toBe('');
});

test('a hand that moves a little during the click still opens the task', async ({ page }) => {
  await openApp(page, '#/tasks');
  await addTask(page, 'Water the plants');
  const box = (await row(page, 'Water the plants').getByText('Water the plants', { exact: true }).boundingBox())!;
  const y = box.y + box.height / 2;
  await page.mouse.move(box.x + 20, y);
  await page.mouse.down();
  await page.mouse.move(box.x + 27, y, { steps: 4 }); // under the 8px that start a drag
  await page.mouse.up();
  await expect(details(page)).toBeVisible();
});

test('dragging a task and letting go over it again does not open its details', async ({ page }) => {
  await openApp(page);
  await createList(page, 'Garden');
  await goTo(page, 'Garden'); // only in a list can tasks be dragged
  await addTask(page, 'Water the plants');
  const box = (await row(page, 'Water the plants').getByText('Water the plants', { exact: true }).boundingBox())!;
  const y = box.y + box.height / 2;
  await page.mouse.move(box.x + 20, y);
  await page.mouse.down();
  await page.mouse.move(box.x + 60, y, { steps: 8 });
  await expect(page.getByText('Water the plants', { exact: true })).toHaveCount(2); // the row and the copy being dragged
  await page.mouse.up();
  await expect(page.getByText('Water the plants', { exact: true })).toHaveCount(1);
  await expect(details(page)).toBeHidden();
});

test('text selected elsewhere on the page does not stop a click on a task', async ({ page }) => {
  await openApp(page, '#/tasks');
  await addTask(page, 'Water the plants');
  await page.evaluate(() => window.getSelection()?.selectAllChildren(document.querySelector('main h2')!));
  await row(page, 'Water the plants').getByText('Water the plants', { exact: true }).click();
  await expect(details(page)).toBeVisible();
  expect(await page.evaluate(() => window.getSelection()?.toString())).toBe('');
});

test('clicks between two tasks select nothing, and text in the details can still be selected', async ({ page }) => {
  await openApp(page, '#/tasks');
  await addTask(page, 'Water the plants');
  await addTask(page, 'Buy stamps');
  const panel = await openDetails(page, 'Water the plants');
  const selectedText = () => page.evaluate(() => window.getSelection()?.toString() ?? '');

  const boxes = [(await row(page, 'Water the plants').boundingBox())!, (await row(page, 'Buy stamps').boundingBox())!].sort((a, b) => a.y - b.y);
  const gap = (boxes[0].y + boxes[0].height + boxes[1].y) / 2;
  await page.mouse.click(boxes[0].x + 150, gap, { clickCount: 3 });
  expect(await selectedText()).toBe('');
  await page.mouse.click(boxes[1].x + 150, boxes[1].y + boxes[1].height + 60, { clickCount: 3 }); // the empty page below
  expect(await selectedText()).toBe('');

  await panel.getByRole('heading', { name: 'Task details' }).dblclick();
  expect((await selectedText()).trim()).not.toBe('');
});

test('tasks of a list are put in order with the mouse and with Alt and the arrow keys, and stay there', async ({ page }) => {
  await openApp(page);
  await createList(page, 'Errands');
  await goTo(page, 'Errands');
  const titles = ['one', 'two', 'three', 'four'];
  for (const title of titles) await addTask(page, title);
  const rows = page.getByRole('main').getByRole('listitem');
  const shown = async () => {
    const texts = await rows.allInnerTexts();
    return texts.map((text) => titles.find((title) => text.includes(title)));
  };
  await expect.poll(shown).toEqual(titles);

  const [from, to] = [(await row(page, 'four').boundingBox())!, (await row(page, 'two').boundingBox())!];
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 12 });
  await page.mouse.up();
  await expect.poll(shown).toEqual(['one', 'four', 'two', 'three']);

  await row(page, 'one').focus();
  await page.keyboard.press('Alt+ArrowDown');
  await expect.poll(shown).toEqual(['four', 'one', 'two', 'three']);
  await page.keyboard.press('Alt+ArrowDown');
  await expect.poll(shown).toEqual(['four', 'two', 'one', 'three']);

  await page.reload();
  await expect.poll(shown).toEqual(['four', 'two', 'one', 'three']);
});

test('Alt and the arrow keys move a task past the next one on screen while a tag filter hides others', async ({ page }) => {
  await openApp(page);
  await sidebar(page).getByRole('button', { name: 'Manage tags' }).click();
  const dialog = page.getByRole('dialog', { name: 'Manage tags' });
  await dialog.getByRole('button', { name: 'New tag', exact: true }).click();
  await dialog.getByPlaceholder('Enter tag name').fill('home');
  await dialog.getByPlaceholder('Enter tag name').press('Enter');
  await expect(dialog.getByRole('button', { name: 'Edit tag home' })).toBeVisible();
  await dialog.getByRole('button', { name: 'Close' }).click();
  await createList(page, 'Errands');
  await goTo(page, 'Errands');
  for (const title of ['one #home', 'two', 'three #home']) await addTask(page, title);
  const rows = page.getByRole('main').getByRole('listitem');
  const shown = async () => {
    const texts = await rows.allInnerTexts();
    return texts.map((text) => ['one', 'two', 'three'].find((title) => text.includes(title)));
  };

  await row(page, 'one').getByRole('button', { name: 'Show only tasks tagged #home' }).click();
  await expect.poll(shown).toEqual(['one', 'three']);
  await row(page, 'one').focus();
  await page.keyboard.press('Alt+ArrowDown');
  await expect.poll(shown).toEqual(['three', 'one']);
  await page.getByRole('button', { name: 'Clear filter', exact: true }).click();
  await expect.poll(shown).toEqual(['two', 'three', 'one']);
});
