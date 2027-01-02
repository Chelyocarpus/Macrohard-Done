import { test, expect } from '../support/test.ts';
import { addTask, openApp, row } from '../support/app.ts';
import { expectSynced, newEmail, restAs, signUp } from '../support/account.ts';
import { comingReminders, savedVersion, sql } from '../support/db.ts';

// What the app and the server agree on for reminders that arrive while the app is closed. The browser's push service is on the
// internet, which these tests can't reach, so a device is registered with plain requests.

const DEVICE = { p_p256dh: 'A'.repeat(87), p_auth: 'B'.repeat(22) };
const address = () => `https://fcm.googleapis.com/fcm/send/${crypto.randomUUID()}`;

test('coming reminders reach the server with the sync, and leave it when the task is done', async ({ page }) => {
  const email = newEmail('push');
  await openApp(page, '#/tasks');
  await signUp(page, email);
  await expectSynced(page, email);
  await addTask(page, 'Dentist tomorrow 15:00 ~30m');
  await addTask(page, 'No reminder here');
  await expect.poll(() => comingReminders(email)).toMatch(/^Dentist\|Reminder · due .*\|14:30$/);

  await row(page, 'Dentist').getByRole('button', { name: /^Complete task/ }).click();
  await expect.poll(() => comingReminders(email)).toBe('');
});

test('a list made from older data changes nothing, and nobody reaches another account\'s reminders', async ({ page, request }) => {
  const email = newEmail('push-stale');
  await openApp(page, '#/tasks');
  await signUp(page, email);
  await addTask(page, 'Dentist tomorrow 15:00 ~30m');
  await expect.poll(() => comingReminders(email)).toContain('Dentist');

  const me = await restAs(request, email);
  const old = { p_profile_id: 'default', p_version: Number(savedVersion(email)) - 1, p_reminders: [] };
  expect((await me.send('POST', 'rpc/save_push_reminders', old)).body).toBe('stale');
  expect(comingReminders(email)).toContain('Dentist');
  for (const table of ['push_reminders', 'push_devices', 'push_deliveries', 'push_settings']) {
    expect((await me.send('POST', table, {})).status, table).toBe(403);
    expect(JSON.stringify(await me.get(table)), table).toContain('permission denied');
  }
  expect((await me.send('POST', 'rpc/claim_push_deliveries', { p_limit: 10 })).status).toBe(403);
});

test('a device moves to whoever signed in on it last', async ({ page, newDevice, request }) => {
  const [first, second] = [newEmail('push-first'), newEmail('push-second')];
  const other = await (await newDevice()).newPage();
  for (const [target, email] of [[page, first], [other, second]] as const) {
    await openApp(target, '#/tasks');
    await signUp(target, email);
    await expectSynced(target, email);
  }
  const device = { ...DEVICE, p_endpoint: address() };
  const [one, two] = [await restAs(request, first), await restAs(request, second)];
  expect((await one.send('POST', 'rpc/register_push_device', device)).body).toBe('ok');
  expect((await two.send('POST', 'rpc/register_push_device', device)).body).toBe('ok');
  await one.send('POST', 'rpc/remove_push_device', { p_endpoint: device.p_endpoint }); // not theirs any more
  expect(sql(`select user_id from public.push_devices where endpoint = '${device.p_endpoint}'`)).toBe(two.userId);
});
