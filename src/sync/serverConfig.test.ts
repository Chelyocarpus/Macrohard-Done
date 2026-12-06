import { describe, expect, it } from 'vitest';
import {
  SERVER_CONFIG_KEY, checkServer, clearServerConfig, loadServerConfig, resolveServer, saveServerConfig, validateServerInput,
} from './serverConfig.ts';
import type { KeyValueStorage } from '../utils/profiles.ts';

function fakeStorage(initial: Record<string, string> = {}, options: { failWrite?: boolean; dropWrite?: boolean } = {}): KeyValueStorage & { data: Record<string, string> } {
  const data = { ...initial };
  return {
    data,
    getItem: (key) => (key in data ? data[key] : null),
    setItem: (key, value) => {
      if (options.failWrite) throw new Error('quota');
      if (!options.dropWrite) data[key] = value;
    },
    removeItem: (key) => { delete data[key]; },
  };
}

const jwt = (role: string) => `h.${btoa(JSON.stringify({ role })).replace(/=+$/, '')}.s`;
const GOOD = { url: 'https://abc.supabase.co', anonKey: jwt('anon') };

describe('validateServerInput', () => {
  it('keeps only the origin and trims the key', () => {
    const result = validateServerInput(' https://abc.supabase.co/rest/v1/?x=1 ', ` ${GOOD.anonKey}\n`);
    expect(result).toEqual({ ok: true, config: GOOD });
  });
  it('accepts http only on localhost', () => {
    expect(validateServerInput('http://127.0.0.1:54321', 'sb_publishable_abc').ok).toBe(true);
    expect(validateServerInput('http://example.com', 'sb_publishable_abc')).toMatchObject({ ok: false, field: 'url' });
  });
  it('refuses empty or malformed input', () => {
    expect(validateServerInput('', 'k')).toMatchObject({ ok: false, field: 'url' });
    expect(validateServerInput('https://abc.supabase.co', '  ')).toMatchObject({ ok: false, field: 'key' });
    expect(validateServerInput('https://abc.supabase.co', 'two words')).toMatchObject({ ok: false, field: 'key' });
    expect(validateServerInput('https://abc.supabase.co', 'x'.repeat(2001))).toMatchObject({ ok: false, field: 'key' });
  });
  it('refuses secret keys', () => {
    expect(validateServerInput('https://abc.supabase.co', jwt('service_role'))).toMatchObject({ ok: false, field: 'key' });
    expect(validateServerInput('https://abc.supabase.co', 'sb_secret_abc')).toMatchObject({ ok: false, field: 'key' });
  });
});

describe('saveServerConfig / loadServerConfig / clearServerConfig', () => {
  it('round-trips a valid server', () => {
    const storage = fakeStorage();
    expect(saveServerConfig(storage, GOOD)).toBe(true);
    expect(loadServerConfig(storage)).toEqual(GOOD);
    expect(clearServerConfig(storage)).toBe(true);
    expect(loadServerConfig(storage)).toBeNull();
  });
  it('refuses to store input the validator refuses', () => {
    const storage = fakeStorage();
    expect(saveServerConfig(storage, { url: 'http://example.com', anonKey: 'k' })).toBe(false);
    expect(saveServerConfig(storage, { url: GOOD.url, anonKey: jwt('service_role') })).toBe(false);
    expect(storage.data[SERVER_CONFIG_KEY]).toBeUndefined();
  });
  it('reports failure and keeps the old setting when the write fails or does not stick', () => {
    const old = JSON.stringify({ url: 'https://old.supabase.co', anonKey: 'sb_publishable_old' });
    for (const options of [{ failWrite: true }, { dropWrite: true }]) {
      const storage = fakeStorage({ [SERVER_CONFIG_KEY]: old }, options);
      expect(saveServerConfig(storage, GOOD)).toBe(false);
      expect(storage.data[SERVER_CONFIG_KEY]).toBe(old);
    }
  });
  it('ignores damaged or tampered saved values', () => {
    for (const raw of ['{', '[]', '"x"', JSON.stringify({ url: 'http://evil.example', anonKey: 'k' }), JSON.stringify({ url: GOOD.url }), JSON.stringify({ url: GOOD.url, anonKey: jwt('service_role') })]) {
      expect(loadServerConfig(fakeStorage({ [SERVER_CONFIG_KEY]: raw }))).toBeNull();
    }
    expect(loadServerConfig(undefined)).toBeNull();
  });
});

describe('resolveServer', () => {
  const storage = fakeStorage({ [SERVER_CONFIG_KEY]: JSON.stringify(GOOD) });
  it('prefers the server built into the app', () => {
    expect(resolveServer('https://built.example', 'key', storage)).toEqual({ config: { url: 'https://built.example', anonKey: 'key' }, source: 'build' });
  });
  it('uses the saved server when the build has none, or only half of one', () => {
    expect(resolveServer(undefined, undefined, storage)).toEqual({ config: GOOD, source: 'device' });
    expect(resolveServer('https://built.example', '', storage)).toEqual({ config: GOOD, source: 'device' });
  });
  it('is null when nothing is set', () => {
    expect(resolveServer('', '', fakeStorage())).toBeNull();
  });
});

describe('checkServer', () => {
  const answer = (status: number, body: BodyInit | null = '{}') => (async () => new Response(body, { status })) as unknown as typeof fetch;
  it('accepts the JSON object Supabase auth returns, asking only its settings endpoint', async () => {
    let requested = '';
    let apikey: string | undefined;
    const fetchFn = (async (input: RequestInfo | URL, init?: RequestInit) => {
      requested = String(input);
      apikey = (init?.headers as Record<string, string> | undefined)?.apikey;
      return new Response('{"external":{}}', { status: 200 });
    }) as typeof fetch;
    expect(await checkServer(GOOD, fetchFn)).toBe('ok');
    expect(requested).toBe('https://abc.supabase.co/auth/v1/settings');
    expect(apikey).toBe(GOOD.anonKey);
  });
  it('tells a rejected key from a wrong address', async () => {
    expect(await checkServer(GOOD, answer(401))).toBe('bad-key');
    expect(await checkServer(GOOD, answer(404))).toBe('not-supabase');
    for (const status of [408, 429, 500, 502, 503]) expect(await checkServer(GOOD, answer(status))).toBe('unreachable');
    expect(await checkServer(GOOD, answer(200, '<html>'))).toBe('not-supabase');
    expect(await checkServer(GOOD, answer(200, '[]'))).toBe('not-supabase');
    expect(await checkServer(GOOD, answer(200, '{"name":"some other api"}'))).toBe('not-supabase');
    expect(await checkServer(GOOD, answer(200, '{"external":"x"}'))).toBe('not-supabase');
  });
  it('reports unreachable on network failure and on timeout, never "wrong"', async () => {
    expect(await checkServer(GOOD, (async () => { throw new TypeError('network'); }) as typeof fetch)).toBe('unreachable');
    const hang = ((_: RequestInfo | URL, init?: RequestInit) => new Promise((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
    })) as typeof fetch;
    expect(await checkServer(GOOD, hang, 20)).toBe('unreachable');
  });
});
