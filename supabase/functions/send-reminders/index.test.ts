import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** Who may start a run, and that nothing is claimed before the setup is complete. Sending itself is tested in deliver.test.ts. */
vi.mock('npm:web-push@4.0.0', () => ({
  getVapidHeaders: (_audience: string, _subject: string, _public: string, privateKey: string) => { if (privateKey === 'broken') throw new Error('Vapid private key should be 32 bytes long'); },
  generateRequestDetails: () => { throw new Error('nothing is due in these tests'); },
}));

const SETTINGS: Record<string, string> = {
  REMINDER_CRON_SECRET: 'the secret', SUPABASE_URL: 'https://db.example', SUPABASE_SERVICE_ROLE_KEY: 'service', VAPID_SUBJECT: 'mailto:a@example.com', VAPID_PUBLIC_KEY: 'public', VAPID_PRIVATE_KEY: 'private',
};
const database = vi.fn<(url: string, request: RequestInit) => Promise<Response>>(async () => Response.json([]));

async function start(settings = SETTINGS) {
  let handler: ((request: Request) => Promise<Response>) | undefined;
  vi.resetModules();
  vi.stubGlobal('Deno', { env: { get: (name: string) => settings[name] }, serve: (given: typeof handler) => { handler = given; } });
  await import('./index.ts');
  return (secret?: string, method = 'POST') => handler!(new Request('https://db.example/functions/v1/send-reminders', { method, headers: secret === undefined ? {} : { 'x-cron-secret': secret } }));
}

beforeEach(() => { database.mockClear(); vi.stubGlobal('fetch', database); vi.spyOn(console, 'error').mockImplementation(() => {}); });
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('send-reminders', () => {
  it('runs for the schedule', async () => {
    const response = await (await start())('the secret');
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ sent: 0, complete: true });
    expect(database.mock.calls.map(([url]) => url)).toEqual(['https://db.example/rest/v1/rpc/claim_push_deliveries']);
  });

  it.each([['no secret', undefined], ['an empty secret', ''], ['a wrong secret', 'the secret?']])('refuses a caller with %s, and asks the database nothing', async (_name, secret) => {
    expect((await (await start())(secret)).status).toBe(401);
    expect(database).not.toHaveBeenCalled();
  });

  it('refuses everyone while no secret is set, and does not tell a stranger what is missing', async () => {
    const response = await (await start({ ...SETTINGS, REMINDER_CRON_SECRET: ' ' }))('');
    expect(response.status).toBe(500);
    expect(await response.text()).not.toContain('SECRET');
    expect(database).not.toHaveBeenCalled();
  });

  it('claims nothing with a push key that can not sign', async () => {
    expect((await (await start({ ...SETTINGS, VAPID_PRIVATE_KEY: 'broken' }))('the secret')).status).toBe(500);
    expect(database).not.toHaveBeenCalled();
  });

  it('takes only POST', async () => {
    expect((await (await start())('the secret', 'GET')).status).toBe(405);
  });
});
