import type { Page } from '@playwright/test';
import { test, expect } from '../support/test.ts';
import { addTask, createProfile, details, message, openApp, sidebar, switchProfile } from '../support/app.ts';

// Reminders sent by the server, from the moment they reach the browser. Chromium hands the service worker a push message here, as
// its push service would. Sending one is tested in supabase/functions/send-reminders.

// Playwright's small headless browser refuses every notification, whatever is allowed. The full one shows them.
test.use({ channel: 'chromium' });

const DATA_KEY = /^todo-clone-(?!.*(sync|backup|corrupt))/;

/**
 * Makes Chromium deliver a push message to the app's service worker, and waits until the browser has taken the notification for it.
 * A test that asked for the notifications before that could make Chromium forget the new one for good: whatever is saved but not on
 * screen yet counts as gone.
 */
async function push(page: Page, data: object | string): Promise<void> {
  const [worker] = page.context().serviceWorkers();
  const shown = () => worker.evaluate(() => {
    const scope = self as unknown as { registration: { showNotification(...args: unknown[]): Promise<void> }; shownForTest?: number };
    if (scope.shownForTest === undefined) {
      scope.shownForTest = 0;
      const show = scope.registration.showNotification.bind(scope.registration);
      scope.registration.showNotification = async (...args) => { await show(...args); scope.shownForTest! += 1; };
    }
    return scope.shownForTest;
  });
  const before = await shown();
  const session = await page.context().newCDPSession(page);
  const registration = new Promise<string>((resolve) => {
    session.on('ServiceWorker.workerRegistrationUpdated', ({ registrations }) => { if (registrations[0]) resolve(registrations[0].registrationId); });
  });
  await session.send('ServiceWorker.enable');
  await session.send('ServiceWorker.deliverPushMessage', { origin: new URL(page.url()).origin, registrationId: await registration, data: typeof data === 'string' ? data : JSON.stringify(data) });
  await session.detach();
  await expect.poll(shown).toBe(before + 1);
}

const notifications = (page: Page) => page.evaluate(async () => {
  const registration = await navigator.serviceWorker.getRegistration('/');
  return (await registration!.getNotifications()).map(({ title, body, tag }) => ({ title, body, tag }));
});

/**
 * Clicks the notification on screen, or one of its buttons, and returns the addresses the service worker opened for it. Nobody can click
 * a real one here, so the worker gets the event itself. 'closed': it finds no window of the app.
 */
async function click(page: Page, action: '' | 'done', app: 'open' | 'closed'): Promise<string[]> {
  const [worker] = page.context().serviceWorkers();
  return worker.evaluate(async ({ action, app }) => {
    const scope = self as unknown as { registration: ServiceWorkerRegistration; clients: Record<string, unknown>; NotificationEvent: new (type: string, init: object) => Event };
    const opened: string[] = [];
    scope.clients.openWindow = async (address: string) => { opened.push(address); return null; };
    if (app === 'closed') scope.clients.matchAll = async () => [];
    const [notification] = await scope.registration.getNotifications();
    const event = new scope.NotificationEvent('notificationclick', { notification, action });
    let work: Promise<unknown> = Promise.resolve();
    Object.defineProperty(event, 'waitUntil', { value: (promise: Promise<unknown>) => { work = promise; } });
    self.dispatchEvent(event);
    await work;
    return opened;
  }, { action, app });
}

/** Gives a task a reminder that came due a minute ago, as if the app had been closed since, and returns what the server would send */
async function makeDue(page: Page, title: string, profileId = 'default') {
  await page.waitForFunction(([name]) => Object.values({ ...localStorage }).some((text) => text.includes(name)), [title]);
  // Leave the app first, so it can't save over the change; this file is on the same address and is not the app
  await page.goto('./manifest.webmanifest');
  return page.evaluate(({ title, profileId, pattern }) => {
    const time = Date.now() - 60_000;
    for (const [key, text] of Object.entries({ ...localStorage })) {
      if (!new RegExp(pattern).test(key) || !text.includes(title)) continue;
      const data = JSON.parse(text);
      const task = (data.tasks ?? []).find((item: { title: string }) => item.title === title);
      if (!task) continue;
      Object.assign(task, { reminder: new Date(time).toISOString(), updatedAt: new Date(time - 3_600_000).toISOString() });
      localStorage.setItem(key, JSON.stringify(data));
      localStorage.setItem('todo-clone-reminder-prefs', JSON.stringify({ enabled: true, since: time - 3_600_000 }));
      return { type: 'reminder', tag: `${profileId}:reminder:${task.id}:${time}`, title, body: 'Reminder', taskId: task.id as string, profileId, time };
    }
    throw new Error('the task was not found in storage');
  }, { title, profileId, pattern: DATA_KEY.source });
}

test.beforeEach(async ({ context, page }) => {
  await context.grantPermissions(['notifications']);
  await openApp(page, '#/tasks');
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
});

test('a reminder shows while the app is closed, and does not alert again when it opens', async ({ page }) => {
  await addTask(page, 'Call Sam');
  const reminder = await makeDue(page, 'Call Sam');
  await push(page, reminder);
  await expect.poll(() => notifications(page)).toEqual([{ title: 'Call Sam', body: 'Reminder', tag: reminder.tag }]);
  await expect.poll(() => page.evaluate(async () => (await (await caches.open('done-push-shown')).keys()).length)).toBe(1);

  await openApp(page, '#/tasks');
  await page.waitForTimeout(3_000); // the first look at the reminders is 1.5 seconds after the start
  await expect(message(page, 'Call Sam')).toBeHidden();
});

test('without a push, the same reminder alerts when the app opens', async ({ page }) => {
  await addTask(page, 'Call Sam');
  await makeDue(page, 'Call Sam');
  await openApp(page, '#/tasks');
  await expect(message(page, 'Call Sam')).toBeVisible();
});

test('in front of the person the app shows its own message, once, and the notification goes away', async ({ page }) => {
  await addTask(page, 'Call Sam');
  const reminder = await makeDue(page, 'Call Sam');
  await openApp(page, '#/tasks');
  await expect(message(page, 'Call Sam')).toBeVisible();
  const told = page.evaluate(() => new Promise((resolve) => {
    navigator.serviceWorker.addEventListener('message', ({ data }) => { if (data.type === 'push-shown') resolve(data.taskId); });
  }));
  await push(page, reminder);
  expect(await told).toBe(reminder.taskId); // the notification was shown, and the app was told
  await expect.poll(() => notifications(page)).toEqual([]);
  await expect(message(page, 'Call Sam')).toHaveCount(1);
});

test('with two windows open, the one in front shows the reminder and the one in the background does not hide it', async ({ context, page }) => {
  await addTask(page, 'Call Sam');
  const reminder = await makeDue(page, 'Call Sam');
  // Time stands still in both windows, so neither looks at the reminders by itself before the push arrives
  const other = await context.newPage();
  for (const window of [page, other]) await window.clock.pauseAt(new Date());
  await other.addInitScript(() => { document.hasFocus = () => false; }); // Playwright lets every window think it is in front
  await openApp(other, '#/tasks');
  await openApp(page, '#/tasks');

  await push(page, reminder);
  await expect(message(page, 'Call Sam')).toBeVisible();
  await expect.poll(() => notifications(page)).toEqual([]);
  await expect(message(other, 'Call Sam')).toBeHidden();
});

test('a window in front that can not show the reminder yet leaves the notification', async ({ page }) => {
  await addTask(page, 'Call Sam');
  const reminder = await makeDue(page, 'Call Sam');
  await page.clock.pauseAt(new Date(Date.now() - 10 * 60_000)); // this device's clock is behind the server's
  await openApp(page, '#/tasks');
  await push(page, reminder);
  await expect.poll(() => page.evaluate(async () => (await (await caches.open('done-push-shown')).keys()).length)).toBe(1); // the worker has finished
  expect(await notifications(page)).toEqual([{ title: 'Call Sam', body: 'Reminder', tag: reminder.tag }]);
  await expect(message(page, 'Call Sam')).toBeHidden();
});

test('a reminder the app has shown does not alert again when the push arrives after it was closed', async ({ page }) => {
  await addTask(page, 'Call Sam');
  const reminder = await makeDue(page, 'Call Sam');
  await openApp(page, '#/tasks');
  await expect(message(page, 'Call Sam')).toBeVisible();
  await expect.poll(() => page.evaluate(async () => (await (await caches.open('done-push-shown')).keys()).length)).toBe(1);

  await page.goto('./manifest.webmanifest'); // the app is closed
  await push(page, reminder);
  await push(page, { ...reminder, tag: 'another', taskId: 'another' }); // the first was shown before this one is sent
  await expect.poll(async () => (await notifications(page)).map(({ tag }) => tag)).toEqual(['another']);
});

test('a reminder for a task that is not on this device yet stays as a notification, also in front of the person', async ({ page }) => {
  const reminder = { type: 'reminder', tag: 'default:reminder:elsewhere:1', title: 'Added on my phone', body: 'Reminder', taskId: 'elsewhere', profileId: 'default', time: Date.now() - 60_000 };
  await page.bringToFront();
  await push(page, reminder);
  await expect.poll(() => page.evaluate(async () => (await (await caches.open('done-push-shown')).keys()).length)).toBe(1); // the worker has finished
  expect(await notifications(page)).toEqual([{ title: 'Added on my phone', body: 'Reminder', tag: reminder.tag }]);
});

test('a reminder that is sent twice alerts once: the second replaces the first without a sound', async ({ page }) => {
  await addTask(page, 'Call Sam');
  const reminder = await makeDue(page, 'Call Sam');
  const shown = () => page.evaluate(async () => (await (await navigator.serviceWorker.getRegistration('/'))!.getNotifications()).map(({ body, silent }) => ({ body, silent })));
  await push(page, reminder);
  await expect.poll(() => page.evaluate(async () => (await (await caches.open('done-push-shown')).keys()).length)).toBe(1);
  expect(await shown()).toEqual([{ body: 'Reminder', silent: false }]);
  await push(page, { ...reminder, body: 'Sent again' });
  await expect.poll(shown).toEqual([{ body: 'Sent again', silent: true }]);
});

test('a message that can not be read still shows something', async ({ page }) => {
  await push(page, 'not a reminder');
  await expect.poll(() => notifications(page)).toEqual([{ title: 'Reminder', body: 'Open the app to see it.', tag: 'reminder-unknown' }]);
});

test('two quick clicks for another profile: the first is carried out, the second does not replace it', async ({ page }) => {
  await createProfile(page, 'Work');
  await switchProfile(page, 'Work');
  await addTask(page, 'First click');
  await addTask(page, 'Second click');
  await page.waitForFunction(() => Object.values({ ...localStorage }).some((text) => text.includes('Second click')));
  const found = await page.evaluate(() => {
    const profileId = (JSON.parse(localStorage.getItem('todo-clone-profiles')!) as { profiles: { id: string; name: string }[] }).profiles.find(({ name }) => name === 'Work')!.id;
    const tasks = Object.values({ ...localStorage }).flatMap((text) => { try { return (JSON.parse(text) as { tasks?: { id: string; title: string }[] }).tasks ?? []; } catch { return []; } });
    return { profileId, ids: ['First click', 'Second click'].map((title) => tasks.find((task) => task.title === title)!.id) };
  });
  await switchProfile(page, 'Personal');

  await page.evaluate(({ profileId, ids }) => {
    for (const taskId of ids) navigator.serviceWorker.dispatchEvent(new MessageEvent('message', { data: { type: 'open-task', taskId, profileId } }));
  }, found);
  await expect(sidebar(page).getByRole('button', { name: 'Profile Work' })).toBeVisible();
  await expect(details(page).getByRole('textbox', { name: 'Task title' })).toHaveValue('First click');
});

test('a reminder from another profile opens its task in that profile', async ({ page }) => {
  await createProfile(page, 'Work');
  await switchProfile(page, 'Work');
  await addTask(page, 'Send the report');
  const profileId = await page.evaluate(() => (JSON.parse(localStorage.getItem('todo-clone-profiles')!) as { profiles: { id: string; name: string }[] }).profiles.find(({ name }) => name === 'Work')!.id);
  const reminder = await makeDue(page, 'Send the report', profileId);
  await openApp(page, '#/tasks');
  await switchProfile(page, 'Personal');

  await page.goto('./manifest.webmanifest'); // the app is closed
  await push(page, reminder);
  await expect.poll(() => notifications(page)).toHaveLength(1);
  const opened = await click(page, '', 'closed');
  expect(opened).toHaveLength(1);
  await page.goto(opened[0]);
  await expect(sidebar(page).getByRole('button', { name: 'Profile Work' })).toBeVisible();
  await expect(details(page).getByRole('textbox', { name: 'Task title' })).toHaveValue('Send the report');
  expect(new URL(page.url()).search).toBe('');
});

test('a button pressed for another profile is carried out there, and not lost when that profile can not be opened', async ({ page }) => {
  await createProfile(page, 'Work');
  await switchProfile(page, 'Work');
  await addTask(page, 'Send the report');
  const profileId = await page.evaluate(() => (JSON.parse(localStorage.getItem('todo-clone-profiles')!) as { profiles: { id: string; name: string }[] }).profiles.find(({ name }) => name === 'Work')!.id);
  const reminder = await makeDue(page, 'Send the report', profileId);
  await openApp(page, '#/tasks');
  await switchProfile(page, 'Personal');
  await push(page, reminder);
  await expect.poll(() => notifications(page)).toHaveLength(1);

  // This browser refuses to save which profile is open, so the switch fails: the worker opens the app with the press in the address
  await page.evaluate(() => {
    const save = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key: string, value: string) { if (key === 'todo-clone-profiles') throw new Error('refused'); save.call(this, key, value); };
  });
  const opened = await click(page, 'done', 'open');
  await expect(message(page, 'Could not open the task')).toBeVisible();
  expect(opened).toEqual([expect.stringMatching(new RegExp(`task=${reminder.taskId}&profile=${profileId}&do=done`))]);

  // The switch works: the press is carried out after the reload, and no second window is opened
  await page.evaluate(() => caches.delete('done-push-shown')); // or the worker takes the reminder for one that was put away
  await page.reload(); // the browser saves again
  await push(page, reminder);
  await expect.poll(() => notifications(page)).toHaveLength(1);
  expect(await click(page, 'done', 'open')).toEqual([]);
  await expect(sidebar(page).getByRole('button', { name: 'Profile Work' })).toBeVisible();
});
