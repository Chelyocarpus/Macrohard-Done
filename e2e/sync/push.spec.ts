import { test, expect } from '../support/test.ts';
import { addTask, openApp, row } from '../support/app.ts';
import { accountEntry, expectSynced, newEmail, openAccount, restAs, signUp } from '../support/account.ts';
import { comingReminders, savedPoint, sessions, sql, sqlMeanwhile } from '../support/db.ts';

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
  const now = savedPoint(email);
  for (const old of [{ ...now, p_seq: now.p_seq - 1 }, { ...now, p_generation: crypto.randomUUID() }]) {
    expect((await me.send('POST', 'rpc/save_push_reminders', { p_profile_id: 'default', ...old, p_reminders: [] })).body).toBe('stale');
  }
  expect(comingReminders(email)).toContain('Dentist');
  for (const table of ['push_reminders', 'push_devices', 'push_deliveries', 'push_settings']) {
    expect((await me.send('POST', table, {})).status, table).toBe(403);
    expect(JSON.stringify(await me.get(table)), table).toContain('permission denied');
  }
  expect((await me.send('POST', 'rpc/claim_push_deliveries', { p_limit: 10 })).status).toBe(403);
});

test('a profile that is deleted takes its reminders with it, and a late list does not bring them back', async ({ page, request }) => {
  const email = newEmail('push-deleted');
  await openApp(page, '#/tasks');
  await signUp(page, email);
  await addTask(page, 'Dentist tomorrow 15:00 ~30m');
  const me = await restAs(request, email);
  await expect.poll(() => comingReminders(email)).toContain('Dentist');
  const point = savedPoint(email);
  expect((await me.send('POST', 'rpc/delete_sync_profile', { p_user_id: me.userId, p_profile_id: 'default' })).body).toBe('deleted');
  expect(comingReminders(email)).toBe('');
  for (const late of [point, savedPoint(email)]) {
    expect((await me.send('POST', 'rpc/save_push_reminders', { p_profile_id: 'default', ...late, p_reminders: [] })).body).toBe('stale');
  }
});

test('a sign-in past its end can not register a device, and one it registered before is forgotten', async ({ page, request }) => {
  const email = newEmail('push-ended');
  await openApp(page, '#/tasks');
  await signUp(page, email);
  await expectSynced(page, email);
  const me = await restAs(request, email);
  const devices = () => sql(`select count(*) from public.push_devices where user_id = '${me.userId}'`);
  expect((await me.send('POST', 'rpc/register_push_device', { ...DEVICE, p_endpoint: address() })).body).toBe('ok');
  sql(`update auth.sessions set not_after = now() - interval '1 minute' where user_id = '${me.userId}'`);
  expect((await me.send('POST', 'rpc/register_push_device', { ...DEVICE, p_endpoint: address() })).status).toBe(403);
  claim(0); // takes nothing, but tidies up first
  expect(devices()).toBe('0');
});

test('an account keeps its soonest reminders, and none that are long past', async ({ page, request }) => {
  const email = newEmail('push-many');
  await openApp(page, '#/tasks');
  await signUp(page, email);
  await expectSynced(page, email);
  const me = await restAs(request, email);
  sql(`insert into public.push_reminders (user_id, profile_id, task_id, remind_at, title, body)
    select '${me.userId}'::uuid, 'another', 'later ' || n, now() + interval '2 days' + n * interval '1 second', 'later', '' from generate_series(1, 5000) n
    union all select '${me.userId}'::uuid, 'another', 'past ' || n, now() - interval '3 hours', 'past', '' from generate_series(1, 50) n`);
  const at = (hours: number) => new Date(Date.now() + hours * 3_600_000).toISOString();
  const list = [{ task_id: 'soon', remind_at: at(1), title: 'soon', body: '' }, { task_id: 'gone', remind_at: at(-3), title: 'gone', body: '' }];
  expect((await me.send('POST', 'rpc/save_push_reminders', { p_profile_id: 'default', ...savedPoint(email), p_reminders: list })).body).toBe('ok');
  expect(sql(`select title, count(*) from public.push_reminders where user_id = '${me.userId}' group by title order by title`)).toBe('later|4999\nsoon|1');
  expect(sql(`select count(*) from public.push_reminders where user_id = '${me.userId}' and task_id = 'later 5000'`)).toBe('0'); // the last one made room
});

test('saving a list does not wait for another profile that is being deleted, so the two can not block each other', async ({ page, request }) => {
  const email = newEmail('push-locked');
  await openApp(page, '#/tasks');
  await signUp(page, email);
  await expectSynced(page, email);
  const me = await restAs(request, email);
  const mine = `user_id = '${me.userId}' and profile_id = 'another'`;
  sql(`insert into public.push_reminders (user_id, profile_id, task_id, remind_at, title, body)
    select '${me.userId}'::uuid, 'another', 'past ' || n, now() - interval '3 hours', 'past', '' from generate_series(1, 5) n
    union all select '${me.userId}'::uuid, 'another', 'later ' || n, now() + interval '2 days' + n * interval '1 second', 'later', '' from generate_series(1, 5000) n`);
  const held = sqlMeanwhile(`select count(*) from (select 1 from public.push_reminders where ${mine} for update) held; select pg_sleep(6);`);
  await expect.poll(() => sql(`select count(*) from pg_stat_activity where query like '%pg_sleep(6)%' and wait_event = 'PgSleep'`)).toBe('1');
  const list = [{ task_id: 'soon', remind_at: new Date(Date.now() + 3_600_000).toISOString(), title: 'soon', body: '' }];
  const save = () => me.send('POST', 'rpc/save_push_reminders', { p_profile_id: 'default', ...savedPoint(email), p_reminders: list });
  const begun = Date.now();
  expect((await save()).body).toBe('ok');
  expect(Date.now() - begun).toBeLessThan(3_000);
  expect(sql(`select count(*) from public.push_reminders where ${mine}`), 'left for the next time').toBe('5005');
  await held;
  expect((await save()).body).toBe('ok');
  expect(sql(`select count(*) from public.push_reminders where ${mine}`)).toBe('4999');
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

test('what the first person on a device was sent does not keep the same reminder from the second', async ({ page, newDevice, request }) => {
  const [first, second] = [newEmail('push-was-sent'), newEmail('push-sent-again')];
  const other = await (await newDevice()).newPage();
  for (const [target, email] of [[page, first], [other, second]] as const) {
    await openApp(target, '#/tasks');
    await signUp(target, email);
    await expectSynced(target, email);
  }
  const device = { ...DEVICE, p_endpoint: address() };
  const [one, two] = [await restAs(request, first), await restAs(request, second)];
  const delivered = () => sql(`select count(*) from public.push_deliveries join public.push_devices on push_devices.id = device_id where endpoint = '${device.p_endpoint}'`);
  await one.send('POST', 'rpc/register_push_device', device);
  sql(`insert into public.push_deliveries (device_id, profile_id, task_id, remind_at, finished_at)
    select id, 'default', 'task', now(), now() from public.push_devices where endpoint = '${device.p_endpoint}'`);
  await one.send('POST', 'rpc/register_push_device', device);
  expect(delivered()).toBe('1'); // the same person again: still known, so it is not sent twice
  await two.send('POST', 'rpc/register_push_device', device);
  expect(delivered()).toBe('0');
});

/** Gives an account reminders that came due some minutes ago, and its devices an age, so that the next claim takes them. In a
 * profile the open app does not have, because the app replaces the list of its own profile after each sync. */
function makeDue(userId: string, titles: string[], minutesAgo: number) {
  sql(`update public.push_devices set created_at = now() - interval '1 day' where user_id = '${userId}';`);
  titles.forEach((title, index) => sql(`insert into public.push_reminders (user_id, profile_id, task_id, remind_at, title, body)
    values ('${userId}', 'another', '${title}', now() - interval '${minutesAgo} minutes' + interval '${index} seconds', '${title}', 'Reminder')`));
}
const claim = (limit: number) => sql(`select title from public.claim_push_deliveries(${limit}) order by title`).split('\n').filter(Boolean);

// One after the other: a claim takes what is due for every account, so a second test at the same time would take the first one's
test.describe('what the server sends', () => {
  test.describe.configure({ mode: 'serial' });

  test('"Sign out everywhere" also stops the reminders of a device where the app is closed', async ({ page, request }) => {
    const email = newEmail('push-everywhere');
    await openApp(page, '#/tasks');
    await signUp(page, email);
    await expectSynced(page, email);
    const phone = await restAs(request, email);
    expect((await phone.send('POST', 'rpc/register_push_device', { ...DEVICE, p_endpoint: address() })).body).toBe('ok');
    makeDue(phone.userId, ['Before'], 5);
    expect(claim(100)).toEqual(['Before']);

    const dialog = await openAccount(page, email);
    await dialog.getByRole('button', { name: 'Sign out of all devices…' }).click();
    await dialog.getByRole('button', { name: 'Sign out everywhere' }).click();
    await expect(accountEntry(page, 'Sign in')).toBeVisible();
    await expect.poll(() => sessions(email)).toBe(0);
    makeDue(phone.userId, ['After'], 4);
    expect(claim(100)).toEqual([]);
    expect(sql(`select count(*) from public.push_devices where user_id = '${phone.userId}'`)).toBe('0');
    // Its old access token still works for up to an hour, but brings no device back
    expect((await phone.send('POST', 'rpc/register_push_device', { ...DEVICE, p_endpoint: address() })).status).toBe(403);
    makeDue(phone.userId, ['Later'], 3);
    expect(claim(100)).toEqual([]);
  });

  test('an account with many reminders at once does not hold up the others', async ({ page, newDevice, request }) => {
    const [busy, calm] = [newEmail('push-busy'), newEmail('push-calm')];
    const other = await (await newDevice()).newPage();
    for (const [target, email] of [[page, busy], [other, calm]] as const) {
      await openApp(target, '#/tasks');
      await signUp(target, email);
      await expectSynced(target, email);
    }
    const [one, two] = [await restAs(request, busy), await restAs(request, calm)];
    for (const account of [one, two]) expect((await account.send('POST', 'rpc/register_push_device', { ...DEVICE, p_endpoint: address() })).body).toBe('ok');
    makeDue(one.userId, ['Busy 1', 'Busy 2', 'Busy 3'], 10);
    makeDue(two.userId, ['Calm'], 5); // due later than all of the others
    expect(claim(2)).toEqual(['Busy 1', 'Calm']);
    expect(claim(100)).toEqual(['Busy 2', 'Busy 3']);
  });
});
