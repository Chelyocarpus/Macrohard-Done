import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BLOCKED_MESSAGE, BUSY_MESSAGE, createGitHubStarter, NOT_AVAILABLE_MESSAGE, NOT_FINISHED_MESSAGE, safeTarget, settleAuthReturn,
  SIGN_OUT_FIRST_MESSAGE, STOPPED_MESSAGE, type GitHubStartDeps,
} from './githubSignIn.ts';
import { CANCELLED_MESSAGE, OFFLINE_MESSAGE, readAuthReturn, STALE_LINK_MESSAGE } from './authFlow.ts';

const SERVER = 'https://abc.supabase.co';

function setup(overrides: Partial<GitHubStartDeps> = {}) {
  const calls = { oauth: [] as unknown[], navigated: [] as string[] };
  let signedOut = true;
  let gate: Promise<void> = Promise.resolve();
  const deps: GitHubStartDeps = {
    enabled: true,
    online: () => true,
    href: () => 'https://me.github.io/app/#/my-day',
    serverUrl: SERVER,
    getClient: async () => {
      await gate;
      return {
        auth: {
          signInWithOAuth: async (params) => { calls.oauth.push(params); return { data: { url: `${SERVER}/auth/v1/authorize?provider=github` }, error: null }; },
        },
      };
    },
    isSignedOut: () => signedOut,
    navigate: (url) => { calls.navigated.push(url); },
    redirectWaitMs: 50,
    ...overrides,
  };
  return { starter: createGitHubStarter(deps), calls, setSignedOut: (v: boolean) => { signedOut = v; }, hold: (p: Promise<void>) => { gate = p; } };
}

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe('starting GitHub sign-in', () => {
  it('asks for the app address without hash or query, with a browser redirect we control, and moves the page', async () => {
    const { starter, calls } = setup();
    const result = starter.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(calls.oauth).toEqual([{ provider: 'github', options: { redirectTo: 'https://me.github.io/app/', skipBrowserRedirect: true } }]);
    expect(calls.navigated).toEqual([`${SERVER}/auth/v1/authorize?provider=github`]);
    await vi.advanceTimersByTimeAsync(60);
    expect(await result).toBe(BLOCKED_MESSAGE); // the page did not leave: told so, not stuck
  });

  it('refuses when the flag is off, offline, signed in, or opened from a file, and asks Supabase for nothing', async () => {
    for (const [overrides, message] of [
      [{ enabled: false }, NOT_AVAILABLE_MESSAGE],
      [{ online: () => false }, OFFLINE_MESSAGE],
      [{ isSignedOut: () => false }, SIGN_OUT_FIRST_MESSAGE],
      [{ href: () => 'file:///a/index.html' }, expect.stringMatching(/web address/)],
    ] as const) {
      const { starter, calls } = setup(overrides);
      expect(await starter.start()).toEqual(message);
      expect(calls.oauth).toHaveLength(0);
      expect(calls.navigated).toHaveLength(0);
    }
  });

  it('a double click makes one request and one redirect', async () => {
    const { starter, calls } = setup();
    const first = starter.start();
    const second = await starter.start();
    expect(second).toBe(BUSY_MESSAGE);
    await vi.advanceTimersByTimeAsync(60);
    await first;
    expect(calls.oauth).toHaveLength(1);
    expect(calls.navigated).toHaveLength(1);
  });

  it('can be started again after it ended (never stuck busy)', async () => {
    const { starter, calls } = setup();
    const first = starter.start();
    await vi.advanceTimersByTimeAsync(60);
    await first;
    const second = starter.start();
    await vi.advanceTimersByTimeAsync(60);
    await second;
    expect(calls.oauth).toHaveLength(2);
  });

  it('a sign-out while waiting for Supabase stops it: the page does not move', async () => {
    let release!: () => void;
    const { starter, calls, hold } = setup();
    hold(new Promise<void>((resolve) => { release = resolve; }));
    const result = starter.start();
    starter.cancel(); // what signOut and a restored page do
    release();
    expect(await result).toBe(STOPPED_MESSAGE);
    expect(calls.oauth).toHaveLength(0);
    expect(calls.navigated).toHaveLength(0);
  });

  it('someone signing in elsewhere in the meantime stops it before the page moves', async () => {
    const { starter, calls, setSignedOut } = setup({
      getClient: async () => ({
        auth: { signInWithOAuth: async () => ({ data: { url: `${SERVER}/auth/v1/authorize` }, error: null }) },
      }),
    });
    const result = starter.start();
    setSignedOut(false);
    expect(await result).toBe(SIGN_OUT_FIRST_MESSAGE);
    expect(calls.navigated).toHaveLength(0);
  });

  it('turns a returned error, a thrown network error, and a lost client into plain sentences and ends', async () => {
    const returned = setup({ getClient: async () => ({ auth: { signInWithOAuth: async () => ({ data: null, error: { code: 'provider_disabled', message: 'Unsupported provider: provider is not enabled' } }) } }) });
    expect(await returned.starter.start()).toMatch(/not turned on/);
    const thrown = setup({ getClient: async () => ({ auth: { signInWithOAuth: async () => { throw new TypeError('Failed to fetch'); } } }) });
    expect(await thrown.starter.start()).toBe(OFFLINE_MESSAGE);
    const lost = setup({ getClient: async () => { throw new Error('Sync is not set up for this copy of the app.'); } });
    expect(await lost.starter.start()).toMatch(/did not work/);
    // each ended, so a new press is allowed
    expect(await lost.starter.start()).toMatch(/did not work/);
  });

  it('does not open an address that is not on the Supabase server', async () => {
    const { starter, calls } = setup({ getClient: async () => ({ auth: { signInWithOAuth: async () => ({ data: { url: 'https://evil.example/authorize' }, error: null }) } }) });
    expect(await starter.start()).toMatch(/unexpected answer/);
    expect(calls.navigated).toHaveLength(0);
  });

  it('a page restored from history (Back from GitHub) ends the wait at once', async () => {
    const { starter } = setup({ redirectWaitMs: 60_000 });
    const result = starter.start();
    await vi.advanceTimersByTimeAsync(0);
    starter.cancel();
    expect(await result).toBe(NOT_FINISHED_MESSAGE);
  });
});

describe('safeTarget', () => {
  it('accepts only the server origin', () => {
    expect(safeTarget(`${SERVER}/auth/v1/authorize?x=1`, SERVER)).toBe(`${SERVER}/auth/v1/authorize?x=1`);
    expect(safeTarget('https://abc.supabase.co.evil.io/x', SERVER)).toBeNull();
    expect(safeTarget('javascript:alert(1)', SERVER)).toBeNull();
    expect(safeTarget(null, SERVER)).toBeNull();
    expect(safeTarget(`${SERVER}/x`, null)).toBeNull();
  });
});

describe('settling the page after coming back', () => {
  function page(startHref: string, opts: { hasSession?: boolean; clientCleans?: boolean; throwOnSession?: boolean; online?: boolean } = {}) {
    const state = { href: startHref, replaced: [] as string[] };
    const arrival = readAuthReturn(startHref);
    const run = () => settleAuthReturn({
      arrival,
      getSession: async () => {
        if (opts.throwOnSession) throw new TypeError('Failed to fetch');
        // the real client removes a used code from the address after a successful exchange
        if (opts.clientCleans) state.href = state.href.replace(/[?&](code|sb_flow_id)=[^&#]*/g, '').replace(/\?$/, '');
        return { hasSession: opts.hasSession ?? false };
      },
      href: () => state.href,
      replaceUrl: (url) => { state.replaced.push(url); state.href = url; },
      online: () => opts.online ?? true,
    });
    return { state, run };
  }

  it('does nothing for an ordinary address', async () => {
    const { state, run } = page('https://x.io/app/#/search', { hasSession: true });
    expect(await run()).toBeNull();
    expect(state.replaced).toEqual([]);
    expect(state.href).toBe('https://x.io/app/#/search');
  });

  it('a good return: signed in, no message, address clean', async () => {
    const { state, run } = page('https://x.io/app/?code=abc&sb_flow_id=1', { hasSession: true, clientCleans: true });
    expect(await run()).toBeNull();
    expect(state.href).toBe('https://x.io/app/');
  });

  it('the person cancelled at GitHub: plain message, address clean', async () => {
    const { state, run } = page('https://x.io/app/?error=access_denied&error_code=oauth_denied&error_description=denied');
    expect(await run()).toBe(CANCELLED_MESSAGE);
    expect(state.href).toBe('https://x.io/app/');
  });

  it('an error in the hash is shown and removed too', async () => {
    const { state, run } = page('https://x.io/app/#error=server_error&error_code=unexpected_failure');
    expect(await run()).toMatch(/had a problem/);
    expect(state.href).toBe('https://x.io/app/');
  });

  it('a reused or old address (code still there, no session): stale message, address clean', async () => {
    const { state, run } = page('https://x.io/app/?code=old&sb_flow_id=1#/my-day', { hasSession: false });
    expect(await run()).toBe(STALE_LINK_MESSAGE);
    expect(state.href).toBe('https://x.io/app/#/my-day');
  });

  it('an old address while another session exists is still reported, not taken for a sign-in', async () => {
    const { state, run } = page('https://x.io/app/?code=old', { hasSession: true, clientCleans: false });
    expect(await run()).toBe(STALE_LINK_MESSAGE);
    expect(state.href).toBe('https://x.io/app/');
  });

  it('a lost connection while reading the session: plain message, address clean', async () => {
    const { state, run } = page('https://x.io/app/?code=abc', { throwOnSession: true });
    expect(await run()).toBe(OFFLINE_MESSAGE);
    expect(state.href).toBe('https://x.io/app/');
  });
});

describe('a request that never answers, and a session that is still being restored', () => {
  it('gives up after the time limit with a message, and can be started again', async () => {
    const { starter, calls } = setup({ requestTimeoutMs: 100, getClient: () => new Promise(() => {}) });
    const result = starter.start();
    await vi.advanceTimersByTimeAsync(150);
    expect(await result).toBe(OFFLINE_MESSAGE);
    expect(calls.navigated).toHaveLength(0);
  });

  it('does not start a second sign-in when the client already has a saved session', async () => {
    const { starter, calls } = setup({
      getClient: async () => ({
        auth: {
          getSession: async () => ({ data: { session: { user: {} } } }),
          signInWithOAuth: async () => { calls.oauth.push('asked'); return { data: { url: `${SERVER}/auth/v1/authorize` }, error: null }; },
        },
      }),
    });
    expect(await starter.start()).toBe(SIGN_OUT_FIRST_MESSAGE);
    expect(calls.oauth).toHaveLength(0);
    expect(calls.navigated).toHaveLength(0);
  });
});

describe('keeping the place before the page moves', () => {
  it('keeps it right before moving, and not at all when the start fails earlier', async () => {
    const order: string[] = [];
    const ok = setup({ beforeNavigate: () => { order.push('saved'); }, navigate: () => { order.push('moved'); } });
    const run = ok.starter.start();
    await vi.advanceTimersByTimeAsync(60);
    await run;
    expect(order).toEqual(['saved', 'moved']);

    const kept: string[] = [];
    const offline = setup({ online: () => false, beforeNavigate: () => { kept.push('saved'); } });
    await offline.starter.start();
    expect(kept).toEqual([]);
  });

  it('a failing save never stops the sign-in', async () => {
    const { starter, calls } = setup({ beforeNavigate: () => { throw new Error('storage full'); } });
    const run = starter.start();
    await vi.advanceTimersByTimeAsync(60);
    await run;
    expect(calls.navigated).toHaveLength(1);
  });
});
