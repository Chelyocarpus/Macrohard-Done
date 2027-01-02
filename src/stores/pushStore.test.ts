import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** When the coming reminders are sent, what Settings says about it, and what happens when the answer is lost or the account changes. */
const TIME = new Date('2026-12-28T12:00:00.000Z');
const memory = () => { const data = new Map<string, string>(); return { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => { data.set(k, v); }, removeItem: (k: string) => { data.delete(k); }, clear: () => data.clear(), key: () => null, length: 0 }; };

type Answer = { data: unknown; error: { code?: string } | null };

async function boot(answer: () => Promise<Answer>) {
  vi.resetModules();
  const { leavePush, pushAfterSync: afterSync, retryPush, setPushClient, usePushStore } = await import('./pushStore.ts');
  const syncAgain = vi.fn();
  const pushAfterSync = (version: number | null) => afterSync(version === null ? null : { generation: 'g', seq: version }, syncAgain);
  const { useReminderStore } = await import('./reminderStore.ts');
  const { useTaskStore } = await import('./taskStore.ts');
  const setTitle = (title: string) => useTaskStore.setState({
    tasks: [{ id: 'a', title, completed: false, reminder: new Date(TIME.getTime() + 3_600_000), updatedAt: TIME, createdAt: TIME }] as never,
  });
  setTitle('First');
  const sent: { version: unknown; titles: string[] }[] = [];
  const client = {
    rpc: (name: string, args?: Record<string, unknown>): Promise<Answer> => {
      if (name !== 'save_push_reminders') return Promise.resolve({ data: null, error: null });
      sent.push({ version: args!.p_generation === 'g' && args!.p_seq, titles: (args!.p_reminders as { title: string }[]).map((item) => item.title) });
      return answer();
    },
  };
  setPushClient(client);
  await vi.advanceTimersByTimeAsync(0);
  const turnOnNotifications = () => useReminderStore.setState({ enabled: true, permission: 'granted' });
  return { leavePush, retryPush, turnOnNotifications, pushAfterSync, setPushClient, usePushStore, setTitle, sent, client, syncAgain };
}

beforeEach(() => {
  vi.useFakeTimers({ now: TIME });
  vi.stubGlobal('localStorage', memory());
  vi.stubGlobal('navigator', { onLine: true });
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

const ok = async () => ({ data: 'ok', error: null });

/** Gives the app a browser and a server that accept this device, and turns notifications on */
async function register(app: Awaited<ReturnType<typeof boot>>, answer: () => Promise<Answer> = ok) {
  const key = new Uint8Array(65).fill(4);
  const device = { subscribed: true, unsubscribe: async () => { device.subscribed = false; return true; } };
  const subscription = { endpoint: 'https://push.example/1', options: { applicationServerKey: key.buffer }, toJSON: () => ({ keys: { p256dh: 'p', auth: 'a' } }), unsubscribe: () => device.unsubscribe() };
  const pushManager = { getSubscription: async () => (device.subscribed ? subscription : null), subscribe: async () => { device.subscribed = true; return subscription; } };
  const registration = { active: {}, pushManager };
  vi.stubGlobal('navigator', { onLine: true, serviceWorker: { getRegistration: async () => registration, ready: Promise.resolve(registration) } });
  const save = app.client.rpc;
  app.client.rpc = (name, args) => {
    if (name === 'push_server_key') return Promise.resolve({ data: btoa(String.fromCharCode(...key)), error: null });
    return name === 'register_push_device' ? answer() : save(name, args);
  };
  app.turnOnNotifications();
  await vi.advanceTimersByTimeAsync(0);
  return device;
}

describe('sending the coming reminders after a sync', () => {
  it('sends them once, and again only when something changed', async () => {
    const app = await boot(ok);
    await app.pushAfterSync(1);
    await app.pushAfterSync(1);
    expect(app.sent).toEqual([{ version: 1, titles: ['First'] }]);
    app.setTitle('Second');
    await app.pushAfterSync(2);
    expect(app.sent).toEqual([{ version: 1, titles: ['First'] }, { version: 2, titles: ['Second'] }]);
  });

  it('syncs again when the server already has newer data, and sends the list of that', async () => {
    let answer = 'stale';
    const app = await boot(async () => ({ data: answer, error: null }));
    await register(app);
    await app.pushAfterSync(1);
    expect(app.syncAgain).toHaveBeenCalledTimes(1);
    answer = 'ok';
    app.setTitle('From another device');
    await app.pushAfterSync(2); // what that sync ends with
    expect(app.sent.at(-1)).toEqual({ version: 2, titles: ['From another device'] });
    expect(app.syncAgain).toHaveBeenCalledTimes(1);
    expect(app.usePushStore.getState().status).toBe('ok');
  });

  it('does not sync for ever when the server always has newer data, says so, and tries again when asked', async () => {
    const app = await boot(async () => ({ data: 'stale', error: null }));
    await register(app);
    for (let version = 1; version <= 6; version++) await app.pushAfterSync(version);
    expect(app.syncAgain).toHaveBeenCalledTimes(3);
    expect(app.usePushStore.getState().status).toBe('unknown');
    await app.retryPush();
    expect(app.syncAgain).toHaveBeenCalledTimes(4);
  });

  it('sends nothing while there are changes that are not synced', async () => {
    const app = await boot(ok);
    await app.pushAfterSync(null);
    expect(app.sent).toEqual([]);
  });

  it('repeats the same list after a lost answer, without later edits, and gives up after three times', async () => {
    const app = await boot(async () => { throw new Error('offline'); });
    await app.pushAfterSync(1);
    app.setTitle('Edited, not synced yet');
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(app.sent).toEqual(Array.from({ length: 4 }, () => ({ version: 1, titles: ['First'] })));
  });

  it('drops the repeat when a newer list was sent', async () => {
    let fail = true;
    const app = await boot(async () => { if (fail) throw new Error('offline'); return ok(); });
    await app.pushAfterSync(1);
    fail = false;
    app.setTitle('Second');
    await app.pushAfterSync(2);
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(app.sent).toEqual([{ version: 1, titles: ['First'] }, { version: 2, titles: ['Second'] }]);
  });

  it('stops when the person signs out', async () => {
    const app = await boot(async () => { throw new Error('offline'); });
    await app.pushAfterSync(1);
    app.setPushClient(null);
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    await app.pushAfterSync(2);
    expect(app.sent).toHaveLength(1);
    expect(app.usePushStore.getState().status).toBe('signed-out');
  });

  it('takes the device off the server before a sign-out, and does not wait long for it', async () => {
    const calls: string[] = [];
    let subscribed = true;
    const subscription = { endpoint: 'https://push.example/1', unsubscribe: async () => { calls.push('unsubscribe'); subscribed = false; return true; } };
    const registration = { active: {}, pushManager: { getSubscription: async () => (subscribed ? subscription : null) } };
    const app = await boot(ok);
    vi.stubGlobal('navigator', { onLine: true, serviceWorker: { getRegistration: async () => registration, ready: Promise.resolve(registration) } });
    app.client.rpc = (name) => { calls.push(name); return new Promise(() => { /* never answers */ }); };
    let left = false;
    void app.leavePush().then(() => { left = true; });
    await vi.advanceTimersByTimeAsync(3_000);
    expect(left).toBe(true);
    expect(calls).toEqual(['remove_push_device', 'unsubscribe']);
  });

  it('waits for a service worker that is still being installed, then says that it did not work', async () => {
    const app = await boot(ok);
    vi.stubGlobal('Notification', { permission: 'granted' });
    vi.stubGlobal('navigator', { onLine: true, serviceWorker: { getRegistration: async () => undefined, ready: new Promise(() => { /* never */ }) } });
    app.turnOnNotifications();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(app.usePushStore.getState().status).toBe('checking');
    await vi.advanceTimersByTimeAsync(10_000);
    expect(app.usePushStore.getState().status).toBe('unknown'); // not 'unsupported': the browser may well be able to
  });

  it('no longer says that reminders arrive when the list could not be saved, and Try again sends it', async () => {
    let online = false;
    const app = await boot(async () => { if (!online) throw new Error('offline'); return ok(); });
    await register(app);
    expect(app.usePushStore.getState().status).toBe('ok');

    await app.pushAfterSync(1);
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(app.sent).toHaveLength(4);
    expect(app.usePushStore.getState().status).toBe('unknown');
    await register(app); // the device registers once more: that says nothing about the list
    expect(app.usePushStore.getState().status).toBe('unknown');
    online = true;
    await app.retryPush();
    expect(app.sent).toHaveLength(5);
    expect(app.usePushStore.getState().status).toBe('ok');

    // The same again, but now the next sync gets through by itself
    online = false;
    await app.pushAfterSync(2);
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(app.usePushStore.getState().status).toBe('unknown');
    online = true;
    await app.pushAfterSync(3);
    expect(app.usePushStore.getState().status).toBe('ok');
  });

  it('registers the device as soon as the server takes a list again, when a plan has started', async () => {
    let plan = false;
    const answer = async () => ({ data: plan ? 'ok' : 'no-plan', error: null });
    const app = await boot(answer);
    await register(app, answer);
    await app.pushAfterSync(1);
    expect(app.usePushStore.getState().status).toBe('no-plan');
    plan = true;
    await app.pushAfterSync(2);
    await vi.advanceTimersByTimeAsync(0);
    expect(app.usePushStore.getState().status).toBe('ok');
  });

  it('says that a plan is needed when the plan ends, and not that reminders arrive', async () => {
    const app = await boot(ok);
    const device = await register(app);
    expect(app.usePushStore.getState().status).toBe('ok');
    app.setPushClient(null, 'no-plan');
    await vi.advanceTimersByTimeAsync(0);
    expect(app.usePushStore.getState().status).toBe('no-plan');
    expect(device.subscribed).toBe(false);
  });

  it('tries again when the browser fails to unsubscribe after a sign-out, but not for ever', async () => {
    const app = await boot(ok);
    const device = await register(app);
    const works = device.unsubscribe;
    const broken = vi.fn(async (): Promise<boolean> => { throw new Error('no'); });
    device.unsubscribe = broken;
    app.setPushClient(null);
    await vi.advanceTimersByTimeAsync(0);
    expect(device.subscribed).toBe(true);
    device.unsubscribe = works;
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(device.subscribed).toBe(false);

    device.subscribed = true;
    device.unsubscribe = broken;
    broken.mockClear();
    app.setPushClient(null);
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    expect(broken).toHaveBeenCalledTimes(4);
  });

  it('does not take a browser that fails to answer for a device that is gone', async () => {
    const app = await boot(ok);
    const device = await register(app);
    const works = navigator.serviceWorker.getRegistration;
    navigator.serviceWorker.getRegistration = async () => { throw new Error('no'); };
    app.setPushClient(null);
    await vi.advanceTimersByTimeAsync(0);
    expect(device.subscribed).toBe(true);
    navigator.serviceWorker.getRegistration = () => new Promise(() => { /* never: the next step must still get its turn */ });
    await vi.advanceTimersByTimeAsync(45_000);
    navigator.serviceWorker.getRegistration = works;
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(device.subscribed).toBe(false);
    expect(app.usePushStore.getState().status).toBe('signed-out');
  });

  it('follows another window that turns notifications off, and removes the device', async () => {
    const listeners: ((event: { key: string }) => void)[] = [];
    vi.stubGlobal('window', { setInterval: () => 0, addEventListener: (name: string, listener: (event: { key: string }) => void) => { if (name === 'storage') listeners.push(listener); } });
    vi.stubGlobal('document', { addEventListener: () => { /* not needed here */ } });
    const app = await boot(ok);
    const device = await register(app);
    expect(app.usePushStore.getState().status).toBe('ok');
    const save = (text: string) => { localStorage.setItem('todo-clone-reminder-prefs', text); for (const listener of listeners) listener({ key: 'todo-clone-reminder-prefs' }); };
    save('not readable');
    await vi.advanceTimersByTimeAsync(0);
    expect(device.subscribed).toBe(true);
    save(JSON.stringify({ enabled: false, since: 1 }));
    await vi.advanceTimersByTimeAsync(0);
    expect(app.usePushStore.getState().status).toBe('off');
    expect(device.subscribed).toBe(false);
  });

  it('asks a server that was not set up again after ten minutes, and then sends the list', async () => {
    let ready = false;
    const app = await boot(async () => (ready ? ok() : { data: null, error: { code: 'PGRST202' } }));
    await app.pushAfterSync(1);
    ready = true;
    await app.pushAfterSync(1);
    expect(app.sent).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    await app.pushAfterSync(1);
    expect(app.sent).toHaveLength(2);
    expect(app.usePushStore.getState().status).toBe('off'); // notifications are off here, and the server works
  });

  it('asks a server without push reminders only once', async () => {
    const app = await boot(async () => ({ data: null, error: { code: 'PGRST202' } }));
    await app.pushAfterSync(1);
    await app.pushAfterSync(2);
    expect(app.sent).toHaveLength(1);
    expect(app.usePushStore.getState().status).toBe('unavailable');
  });
});
