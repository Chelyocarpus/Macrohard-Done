import { describe, expect, it, vi } from 'vitest';
import { messageFor } from '../../../src/utils/reminderEngine.ts';
import { BATCH_SIZE, MAX_BATCHES, START_LIMIT_MS, deliverDue, isPushAddress, outcomeOf, payloadFor, type DeliverDeps, type Delivery, type Outcome } from './deliver.ts';

const NOW = Date.parse('2026-12-28T15:00:20.000Z');

const delivery = (id: string, over: Partial<Delivery> = {}): Delivery => ({
  delivery_id: id, attempt: 1, endpoint: `https://fcm.googleapis.com/fcm/send/${id}`, p256dh: 'key', auth: 'auth',
  profile_id: 'default', task_id: `task-${id}`, remind_at: '2026-12-28T15:00:00+00:00', title: 'Call Sam', body: 'Reminder · 15:00', ...over,
});

/** A server holding `due`, where every claim takes the next ones */
function setup(due: Delivery[], over: Partial<DeliverDeps> = {}) {
  const queue = [...due];
  const finished: [string, Outcome][] = [];
  const logs: string[] = [];
  const send = vi.fn<DeliverDeps['send']>(async () => 201);
  const deps: DeliverDeps = {
    now: () => NOW,
    claim: async (limit) => queue.splice(0, limit),
    send,
    finish: async (item, outcome) => { finished.push([item.delivery_id, outcome]); },
    log: (message) => { logs.push(message); },
    ...over,
  };
  return { deps, finished, logs, send };
}

describe('deliverDue', () => {
  it('sends what is due and notes it', async () => {
    const { deps, finished, send } = setup([delivery('a'), delivery('b')]);
    expect(await deliverDue(deps)).toEqual({ sent: 2, refused: 0, retry: 0, gone: 0, unnoted: 0, complete: true });
    expect(finished).toEqual([['a', 'sent'], ['b', 'sent']]);
    expect(send.mock.calls[0][2]).toBe(3580); // what is left of the hour
  });

  it('goes on when one device fails, and tells the failures apart', async () => {
    const status: Record<string, number> = { gone: 410, busy: 503, bad: 400, fine: 201 };
    const { deps, finished } = setup(['gone', 'busy', 'bad', 'lost', 'fine'].map((id) => delivery(id)), {
      send: async (item) => {
        if (item.delivery_id === 'lost') throw new Error('timed out');
        return status[item.delivery_id];
      },
    });
    expect(await deliverDue(deps)).toMatchObject({ sent: 1, gone: 1, retry: 2, refused: 1, complete: true });
    expect(Object.fromEntries(finished)).toEqual({ gone: 'gone', busy: 'retry', bad: 'refused', lost: 'retry', fine: 'sent' });
  });

  it('counts a message whose result could not be noted, and does not send it again', async () => {
    const { deps, send } = setup([delivery('a')], { finish: async () => { throw new Error('offline'); } });
    expect(await deliverDue(deps)).toMatchObject({ sent: 1, unnoted: 1 });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('never contacts an address that is not a push service', async () => {
    const { deps, finished, send } = setup([delivery('a', { endpoint: 'https://169.254.169.254/latest' })]);
    await deliverDue(deps);
    expect(send).not.toHaveBeenCalled();
    expect(finished).toEqual([['a', 'refused']]);
  });

  it('stops after the batch limit and says it is not complete', async () => {
    const { deps, send } = setup(Array.from({ length: BATCH_SIZE * MAX_BATCHES + 1 }, (_, index) => delivery(String(index))));
    expect(await deliverDue(deps)).toMatchObject({ sent: BATCH_SIZE * MAX_BATCHES, complete: false });
    expect(send).toHaveBeenCalledTimes(BATCH_SIZE * MAX_BATCHES);
  });

  it('starts no new batch after the time limit', async () => {
    let now = NOW;
    const { deps, send } = setup(Array.from({ length: BATCH_SIZE * 2 }, (_, index) => delivery(String(index))), { now: () => now });
    const claim = deps.claim;
    deps.claim = async (limit) => { const items = await claim(limit); now += START_LIMIT_MS; return items; };
    expect(await deliverDue(deps)).toMatchObject({ complete: false });
    expect(send).toHaveBeenCalledTimes(BATCH_SIZE);
  });

  it('ends within the 150 seconds a run gets when a batch starts at the last moment and every request is as slow as allowed', async () => {
    vi.useFakeTimers({ now: NOW });
    try {
      const after = (ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms); });
      const { deps } = setup(Array.from({ length: BATCH_SIZE * MAX_BATCHES }, (_, index) => delivery(String(index))), { now: Date.now });
      const { claim } = deps;
      let batch = 0;
      deps.claim = async (limit) => { batch += 1; await after(batch === 1 ? START_LIMIT_MS - 1 : 10_000); return claim(limit); };
      deps.send = async () => { if (batch > 1) await after(10_000); return 201; };
      deps.finish = async () => { if (batch > 1) await after(10_000); };
      const run = deliverDue(deps);
      await vi.runAllTimersAsync();
      expect(await run).toMatchObject({ sent: BATCH_SIZE * 2, complete: false });
      expect(Date.now() - NOW).toBeLessThan(150_000);
    } finally {
      vi.useRealTimers();
    }
  });

  it('reports a failed claim instead of calling it an empty one', async () => {
    const { deps } = setup([], { claim: async () => { throw new Error('claim_push_deliveries answered 500'); } });
    await expect(deliverDue(deps)).rejects.toThrow('500');
  });

  it('keeps titles, addresses and keys out of the log', async () => {
    const { deps, logs } = setup([delivery('a')], { send: async () => 500 });
    await deliverDue(deps);
    expect(logs.join()).toContain('500');
    expect(logs.join()).not.toMatch(/Call Sam|fcm|key/);
  });
});

describe('payloadFor', () => {
  it('uses the tag of the app\'s own alert, so the two replace each other', () => {
    const time = Date.parse('2026-12-28T15:00:00.000Z');
    const own = messageFor({ taskId: 'task-a', title: 'Call Sam', time }, time);
    expect(JSON.parse(payloadFor(delivery('a')))).toMatchObject({ tag: `${delivery('a').profile_id}:${own.tag}`, taskId: 'task-a', time });
  });

  it('gives the same task in two profiles two tags, so one does not replace the other', () => {
    const [one, two] = ['default', 'work'].map((profile_id) => (JSON.parse(payloadFor({ ...delivery('a'), profile_id })) as { tag: string }).tag);
    expect(one).not.toBe(two);
  });
});

describe('isPushAddress', () => {
  it.each([
    'https://fcm.googleapis.com/fcm/send/x', 'https://updates.push.services.mozilla.com/wpush/v2/x',
    'https://web.push.apple.com/x', 'https://wns2-par02p.notify.windows.com/w/?token=x',
  ])('accepts %s', (address) => expect(isPushAddress(address)).toBe(true));

  it.each([
    'http://fcm.googleapis.com/x', 'https://fcm.googleapis.com:8443/x', 'https://fcm.googleapis.com@evil.test/x',
    'https://fcm.googleapis.com.evil.test/x', 'https://evilpush.apple.com/x', 'https://localhost/x', 'not an address',
  ])('refuses %s', (address) => expect(isPushAddress(address)).toBe(false));
});

describe('outcomeOf', () => {
  it.each([[201, 'sent'], [301, 'refused'], [403, 'refused'], [404, 'gone'], [410, 'gone'], [413, 'refused'], [429, 'retry'], [500, 'retry']] as const)(
    '%i is %s', (status, outcome) => expect(outcomeOf(status)).toBe(outcome));
});
