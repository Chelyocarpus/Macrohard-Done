import { describe, expect, it, vi } from 'vitest';
import type { Task } from '../types/index.ts';
import { parseShown } from '../utils/pushShown.ts';
import { MAX_PUSH_REMINDERS, collectPushReminders, registerDevice, removeDevice, savePushReminders, type PushService, type Subscription } from './pushReminders.ts';

const NOW = new Date(2026, 11, 28, 12, 0).getTime();
const HOUR = 3_600_000;

const task = (id: string, over: Partial<Task> = {}): Task => ({
  id, title: `Task ${id}`, completed: false, reminder: new Date(NOW + HOUR), updatedAt: new Date(NOW - 2 * HOUR), createdAt: new Date(NOW - 2 * HOUR), ...over,
} as Task);

describe('collectPushReminders', () => {
  it('takes coming reminders, the soonest first', () => {
    const list = collectPushReminders([task('later', { reminder: new Date(NOW + 2 * HOUR) }), task('soon')], NOW);
    expect(list.map((item) => item.task_id)).toEqual(['soon', 'later']);
    expect(list[0]).toMatchObject({ remind_at: new Date(NOW + HOUR).toISOString(), title: 'Task soon' });
  });

  it('leaves out completed, old, and changed-since reminders', () => {
    expect(collectPushReminders([
      task('done', { completed: true }), task('none', { reminder: undefined }), task('old', { reminder: new Date(NOW - 2 * HOUR), updatedAt: new Date(NOW - 5 * HOUR) }),
      task('edited', { reminder: new Date(NOW - 60_000), updatedAt: new Date(NOW) }),
    ], NOW)).toEqual([]);
  });

  it('keeps one that came due a moment ago, so an upload right then does not lose it', () => {
    expect(collectPushReminders([task('now', { reminder: new Date(NOW - 30_000) })], NOW)).toHaveLength(1);
  });

  it('works out a reminder before the due time, and follows a snooze', () => {
    const due = { reminder: undefined, dueDate: new Date(2026, 11, 29), dueTime: 15 * 60, remindBefore: 30 };
    expect(collectPushReminders([task('a', due)], NOW)[0].remind_at).toBe(new Date(2026, 11, 29, 14, 30).toISOString());
    const snoozed = task('b', { reminder: new Date(NOW - HOUR), snoozedUntil: new Date(NOW + 60_000) });
    expect(collectPushReminders([snoozed], NOW)[0].remind_at).toBe(new Date(NOW + 60_000).toISOString());
  });

  it('sends only text the database accepts', () => {
    const [half, long, empty] = collectPushReminders([
      task('a', { title: 'bad \ud83d half \0 zero' }), task('b', { title: '🎉'.repeat(300) }), task('c', { title: '  ' }),
    ], NOW);
    expect(half.title).toBe('bad \ufffd half  zero');
    expect(Array.from(long.title)).toHaveLength(200);
    expect(empty.title).toBe('Untitled task');
  });

  it('stays within the number the server takes', () => {
    expect(collectPushReminders(Array.from({ length: MAX_PUSH_REMINDERS + 5 }, (_, index) => task(String(index))), NOW)).toHaveLength(MAX_PUSH_REMINDERS);
  });
});

const KEY = btoa(String.fromCharCode(4, ...Array.from({ length: 64 }, (_, index) => index))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '');

function browser(existing?: Partial<Subscription>) {
  const make = (over: Partial<Subscription> = {}): Subscription => ({
    endpoint: 'https://fcm.googleapis.com/fcm/send/new', options: { applicationServerKey: null },
    toJSON: () => ({ keys: { p256dh: 'p', auth: 'a' } }), unsubscribe: async () => { current = null; return true; }, ...over,
  });
  let current: Subscription | null = existing ? make(existing) : null;
  const push = {
    getSubscription: vi.fn(async () => current),
    subscribe: vi.fn(async (options: { applicationServerKey: Uint8Array<ArrayBuffer> }) => (current = make({ options: { applicationServerKey: options.applicationServerKey.buffer } }))),
  } satisfies PushService;
  return { push, current: () => current };
}

type Answer = { data: unknown; error: { code?: string } | null };
const server = (answers: Record<string, Answer | Error>) => ({
  rpc: vi.fn(async (name: string) => {
    const answer = answers[name] ?? { data: null, error: null };
    if (answer instanceof Error) throw answer;
    return answer;
  }),
});
const good = { push_server_key: { data: KEY, error: null }, register_push_device: { data: 'ok', error: null } };

describe('registerDevice', () => {
  it('subscribes and tells the server; a second start reuses the subscription', async () => {
    const { push } = browser();
    const client = server(good);
    expect(await registerDevice(client, push, () => true)).toBe('ok');
    expect(await registerDevice(client, push, () => true)).toBe('ok');
    expect(push.subscribe).toHaveBeenCalledTimes(1);
  });

  it('subscribes again when the server has a new key', async () => {
    const { push, current } = browser({ options: { applicationServerKey: new Uint8Array(65).buffer } });
    const old = current()!;
    const unsubscribe = vi.spyOn(old, 'unsubscribe');
    expect(await registerDevice(server(good), push, () => true)).toBe('ok');
    expect(unsubscribe).toHaveBeenCalledTimes(1);
    expect(push.subscribe).toHaveBeenCalledTimes(1);
    expect(current()).not.toBe(old);
  });

  it('gives up when the browser never finishes unsubscribing, so the next try can start', async () => {
    vi.useFakeTimers();
    try {
      const { push } = browser({ options: { applicationServerKey: new Uint8Array(65).buffer }, unsubscribe: () => new Promise(() => { /* never */ }) });
      const result = registerDevice(server(good), push, () => true);
      await vi.advanceTimersByTimeAsync(20_000);
      expect(await result).toBe('unknown');
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([
    ['the server has no push reminders', { push_server_key: { data: null, error: { code: 'PGRST202' } } }, 'unavailable'],
    ['the setup is not finished', { push_server_key: { data: null, error: null } }, 'unavailable'],
    ['the server fails', { push_server_key: { data: null, error: { code: '500' } } }, 'unknown'],
    ['the account has no plan', { ...good, register_push_device: { data: 'no-plan', error: null } }, 'no-plan'],
    ['the answer is lost', { ...good, register_push_device: new Error('timed out') }, 'unknown'],
  ] as const)('says so when %s', async (_name, answers, expected) => {
    expect(await registerDevice(server(answers), browser().push, () => true)).toBe(expected);
  });

  it('leaves no subscription when the person signs out during the registration', async () => {
    const { push, current } = browser();
    let wanted = true;
    const client = { rpc: async (name: string) => { if (name === 'register_push_device') wanted = false; return good[name as keyof typeof good]; } };
    expect(await registerDevice(client, push, () => wanted)).toBe('unknown');
    expect(current()).toBeNull();
  });

  it('knows a browser without push', async () => {
    expect(await registerDevice(server(good), null, () => true)).toBe('unsupported');
  });
});

describe('removeDevice', () => {
  it('unsubscribes also when the server can not be reached', async () => {
    const { push, current } = browser({});
    expect(await removeDevice(server({ remove_push_device: new Error('offline') }), push)).toBe(true);
    expect(current()).toBeNull();
  });

  it('is not certain when the browser fails', async () => {
    expect(await removeDevice(null, { ...browser({}).push, getSubscription: async () => { throw new Error('no'); } })).toBe(false);
  });
});

describe('savePushReminders', () => {
  it.each([
    [{ data: 'ok', error: null }, 'ok'], [{ data: 'stale', error: null }, 'stale'], [{ data: 'no-plan', error: null }, 'no-plan'],
    [{ data: null, error: { code: 'PGRST202' } }, 'unavailable'], [{ data: null, error: { code: '22023' } }, 'unknown'], [new Error('lost'), 'unknown'],
  ] as const)('answers %j with %s', async (answer, expected) => {
    expect(await savePushReminders(server({ save_push_reminders: answer }), 'default', { generation: 'g', seq: 1 }, [])).toBe(expected);
  });
});

describe('parseShown', () => {
  it('reads what the service worker writes, also in a subfolder', () => {
    expect(parseShown('https://example.com/app/push-shown/work/task%2F1/1798470000000')).toEqual({ profileId: 'work', taskId: 'task/1', time: 1798470000000 });
  });
  it.each(['https://example.com/push-shown/work/1', 'https://example.com/push-shown/work/1/soon', 'nonsense'])('ignores %s', (address) => {
    expect(parseShown(address)).toBeNull();
  });
});
