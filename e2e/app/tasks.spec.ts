import { test, expect } from '../support/test.ts';
import { addTask, details, goTo, message, openApp, openDetails, row } from '../support/app.ts';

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
