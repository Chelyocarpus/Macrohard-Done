import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The store's plan paths, with a fake Supabase client: no plan means no engine and no upload; a failed lookup still allows
 * syncing; Check again is one lookup at a time; a sign-out during a lookup is not undone by a late answer.
 */
type RpcAnswer = { data: unknown; error: { message?: string } | null };
const fake = vi.hoisted(() => {
  const state = {
    rpcCalls: 0,
    fromCalls: 0,
    rpc: null as null | (() => Promise<unknown>),
    session: null as null | { user: { id: string; email: string; app_metadata: object; identities: unknown[] } },
    getSessionThrows: false,
    listener: null as null | ((event: string, session: unknown) => void),
    pushes: 0,
    push: null as null | (() => Promise<unknown>),
    list: null as null | (() => Promise<unknown[]>),
    remove: null as null | (() => Promise<void>),
    modal: null as null | object,
    complete: true,
  };
  return state;
});

vi.mock('../sync/supabaseRemote.ts', () => ({
  isSyncConfigured: true,
  isGitHubLoginEnabled: false,
  isPlanRequired: true,
  syncServerSource: 'build',
  syncServerUrl: 'https://example.supabase.co',
  canChooseSyncServer: false,
  createSupabaseRemote: () => ({ fetch: async () => null, push: () => { fake.pushes += 1; return fake.push!(); } }),
  createCloudProfiles: () => ({ list: async () => ({ profiles: await fake.list!(), complete: fake.complete }), updateLabel: async () => {}, remove: () => fake.remove!() }),
  getSupabase: async () => ({
    // Only the plan lookup is counted and answered; to anything else this server says that it has no such function
    rpc: (name: string) => {
      if (name !== 'has_sync_plan') return Promise.resolve({ data: null, error: { code: 'PGRST202' } });
      fake.rpcCalls += 1;
      return fake.rpc!();
    },
    from: () => { fake.fromCalls += 1; throw new Error('no table access expected'); },
    auth: {
      getSession: async () => {
        if (fake.getSessionThrows) throw new Error('storage');
        return { data: { session: fake.session }, error: null };
      },
      signOut: async () => { fake.session = null; return { error: null }; },
      onAuthStateChange: (callback: (event: string, session: unknown) => void) => { fake.listener = callback; return { data: { subscription: { unsubscribe() {} } } }; },
    },
  }),
}));

const user = { user: { id: 'u1', email: 'a@example.com', app_metadata: { provider: 'email' }, identities: [] } };
const madeAt = (created: string, signedIn: string) => ({ user: { ...user.user, created_at: created, last_sign_in_at: signedIn } });
const memory = () => { const data = new Map<string, string>(); return { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => { data.set(k, v); }, removeItem: (k: string) => { data.delete(k); }, clear: () => data.clear(), key: () => null, length: 0 }; };

async function boot() {
  vi.resetModules();
  const { useSyncStore } = await import('./syncStore.ts');
  useSyncStore.getState().init();
  await vi.advanceTimersByTimeAsync(0); // the client loads, the listener is attached
  const signIn = async (session = user) => {
    fake.session = session;
    fake.listener!('SIGNED_IN', session);
    await vi.advanceTimersByTimeAsync(0);
  };
  return { store: useSyncStore, signIn };
}
const answer = (value: RpcAnswer) => () => Promise.resolve(value);

beforeEach(() => {
  vi.useFakeTimers();
  fake.rpcCalls = 0; fake.fromCalls = 0; fake.session = null; fake.getSessionThrows = false; fake.listener = null;
  fake.rpc = answer({ data: true, error: null });
  fake.pushes = 0; fake.push = async () => ({ ok: true, version: 1 }); fake.list = async () => []; fake.remove = async () => {}; fake.modal = null; fake.complete = true;
  vi.stubGlobal('localStorage', memory());
  vi.stubGlobal('navigator', { onLine: true });
  vi.stubGlobal('document', { addEventListener() {}, getElementById: () => null, querySelector: () => fake.modal, visibilityState: 'visible' });
  vi.stubGlobal('window', { addEventListener() {}, setInterval: (...args: Parameters<typeof setInterval>) => setInterval(...args), clearInterval: (id: number) => clearInterval(id), setTimeout: (...args: Parameters<typeof setTimeout>) => setTimeout(...args), clearTimeout: (id: number) => clearTimeout(id), location: { href: 'http://localhost/', hash: '', assign() {}, reload() {} }, history: { state: null, replaceState() {} }, sessionStorage: memory() });
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('after a long time offline', () => {
  /** Signed in with every upload failing until the automatic retries have stopped */
  async function offlineForLong() {
    const listeners = new Map<string, () => void>();
    (window as unknown as { addEventListener: (event: string, run: () => void) => void }).addEventListener = (event, run) => { listeners.set(event, run); };
    fake.push = async () => { throw new Error('offline'); };
    const { store, signIn } = await boot();
    await signIn();
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    const tried = fake.pushes;
    expect(tried).toBeGreaterThan(1);
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    expect(fake.pushes).toBe(tried); // the retries have stopped
    return { store, listeners, tried };
  }

  it('the returning connection uploads by itself', async () => {
    const { store, listeners } = await offlineForLong();
    fake.push = async () => ({ ok: true, version: 1 });
    listeners.get('online')!();
    await vi.advanceTimersByTimeAsync(0);
    expect(store.getState().phase).toBe('idle');
  });

  it('a connection that returns right after a failed try is put off, not forgotten', async () => {
    const { store, listeners, tried } = await offlineForLong();
    listeners.get('online')!();
    await vi.advanceTimersByTimeAsync(0);
    expect(fake.pushes).toBe(tried + 1); // still failing
    fake.push = async () => ({ ok: true, version: 1 });
    listeners.get('online')!();
    await vi.advanceTimersByTimeAsync(14_000);
    expect(fake.pushes).toBe(tried + 1);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(store.getState().phase).toBe('idle');
  });

  it('coming back to the window tries once, and does not start the retries again', async () => {
    const { listeners, tried } = await offlineForLong();
    listeners.get('focus')!();
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    expect(fake.pushes).toBe(tried + 1);
  });
});

describe('sync plan in the store', () => {
  it('no plan: signed in, phase needs-plan, nothing is read or uploaded', async () => {
    fake.rpc = answer({ data: false, error: null });
    const { store, signIn } = await boot();
    await signIn();
    expect(store.getState().phase).toBe('needs-plan');
    expect(store.getState().identity?.label).toBe('a@example.com');
    expect(fake.fromCalls).toBe(0);
  });

  it('a lookup that fails does not lock the person out: sync starts (the server decides)', async () => {
    fake.rpc = answer({ data: null, error: { message: 'boom' } });
    const { store, signIn } = await boot();
    await signIn();
    expect(store.getState().phase).not.toBe('needs-plan');
    expect(store.getState().identity).not.toBeNull();
  });

  it('Check again presses at the same time make ONE lookup, and a found plan starts syncing', async () => {
    fake.rpc = answer({ data: false, error: null });
    const { store, signIn } = await boot();
    await signIn();
    const before = fake.rpcCalls;
    fake.rpc = answer({ data: true, error: null });
    const first = store.getState().recheckPlan();
    const second = store.getState().recheckPlan();
    await vi.advanceTimersByTimeAsync(0);
    await Promise.all([first, second]);
    expect(fake.rpcCalls - before).toBe(1);
    expect(store.getState().phase).not.toBe('needs-plan');
    expect(store.getState().authBusy).toBe(false);
  });

  it('still no plan: stays on needs-plan with the "not found yet" sentence, and can be pressed again', async () => {
    fake.rpc = answer({ data: false, error: null });
    const { store, signIn } = await boot();
    await signIn();
    await store.getState().recheckPlan();
    expect(store.getState().phase).toBe('needs-plan');
    expect(store.getState().message).toMatch(/No plan found yet/);
    expect(store.getState().authBusy).toBe(false);
  });

  it('a session check that throws is "could not check", not "no plan found"', async () => {
    fake.rpc = answer({ data: false, error: null });
    const { store, signIn } = await boot();
    await signIn();
    fake.getSessionThrows = true;
    await store.getState().recheckPlan();
    expect(store.getState().phase).toBe('needs-plan');
    expect(store.getState().message).toMatch(/Could not check right now/);
    expect(store.getState().authBusy).toBe(false);
  });

  it('an upload refused because the plan ended: the plan message, and no more tries', async () => {
    fake.push = async () => ({ ok: false, reason: 'refused', message: 'new row violates row-level security policy for table "user_snapshots"' });
    const { store, signIn } = await boot();
    await signIn();
    expect(store.getState().phase).toBe('needs-plan');
    expect(store.getState().identity).not.toBeNull();
    expect(fake.pushes).toBe(1);
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(fake.pushes).toBe(1);
  });

  it('an upload whose answer was lost is not called a missing plan: it is unconfirmed, and checked again', async () => {
    fake.push = async () => { throw new Error('The request timed out.'); };
    const { store, signIn } = await boot();
    await signIn();
    expect(store.getState().phase).toBe('unknown');
    fake.push = async () => ({ ok: true, version: 1 });
    await vi.advanceTimersByTimeAsync(31_000);
    expect(fake.pushes).toBe(2);
    expect(store.getState().phase).toBe('idle');
  });

  it('is "syncing" from the sign-in until the first sync has finished, never "up to date" before', async () => {
    let release: (rows: unknown[]) => void = () => {};
    fake.list = () => new Promise((resolve) => { release = resolve; });
    const { store, signIn } = await boot();
    const phases: string[] = [];
    store.subscribe((state) => { phases.push(state.phase); });
    await signIn();
    expect(store.getState().phase).toBe('syncing');
    expect(fake.pushes).toBe(0);
    release([]);
    await vi.advanceTimersByTimeAsync(0);
    expect(store.getState().phase).toBe('idle');
    expect(store.getState().lastSyncedAt).not.toBeNull();
    expect(phases.slice(0, phases.indexOf('idle')).every((phase) => phase === 'syncing')).toBe(true);
  });

  describe('the first look at a new account', () => {
    const fresh = madeAt('2026-12-27T10:00:00Z', '2026-12-27T10:00:01Z');
    const shown = async () => {
      const { useUiStore } = await import('./uiStore.ts');
      const { signInOpen, signInView } = useUiStore.getState();
      return signInOpen ? signInView : null;
    };

    it('opens for a new account, with or without a plan, and not again on this device', async () => {
      for (const data of [true, false]) {
        localStorage.clear();
        fake.rpc = answer({ data, error: null });
        await (await boot()).signIn(fresh);
        expect(await shown()).toBe('welcome');
        await (await boot()).signIn(fresh);
        expect(await shown()).toBeNull();
      }
    });

    it('does not open for an older account, or when the times are missing', async () => {
      await (await boot()).signIn(madeAt('2026-12-20T10:00:00Z', '2026-12-27T10:00:01Z'));
      expect(await shown()).toBeNull();
      await (await boot()).signIn();
      expect(await shown()).toBeNull();
    });

    it('is not handed to an older account that signs in after the session ended while it was open', async () => {
      const { store, signIn } = await boot();
      await signIn(fresh);
      expect(await shown()).toBe('welcome');
      fake.listener!('SIGNED_OUT', null);
      await vi.advanceTimersByTimeAsync(0);
      expect(store.getState().identity).toBeNull();
      expect(await shown()).toBe('account');
      await signIn(madeAt('2025-01-01T10:00:00Z', '2026-12-27T11:00:00Z'));
      expect(await shown()).not.toBe('welcome');
    });

    it('waits for the next start when another dialog is open', async () => {
      fake.modal = {};
      await (await boot()).signIn(fresh);
      expect(await shown()).toBeNull();
      fake.modal = null;
      await (await boot()).signIn(fresh);
      expect(await shown()).toBe('welcome');
    });
  });

  /** A signed-in app with a second profile, "Work" */
  const withSecondProfile = async () => {
    const { store, signIn } = await boot();
    await signIn();
    const { useProfileStore } = await import('./profileStore.ts');
    const { NoPlanError } = await import('../sync/syncPlan.ts'); // the class the freshly loaded store compares with
    const { profile } = useProfileStore.getState().create('Work', '#2563eb');
    return {
      store,
      NoPlanError,
      removeWork: () => useProfileStore.getState().remove(profile!.id),
      hasWork: () => useProfileStore.getState().profiles.some((p) => p.name === 'Work'),
    };
  };

  it('deleting a profile right after the plan ended: it stays, and the plan message shows', async () => {
    const { store, NoPlanError, removeWork, hasWork } = await withSecondProfile();
    expect(store.getState().phase).toBe('idle');
    let asked = 0;
    fake.remove = async () => { asked += 1; throw new NoPlanError(); };
    expect(await removeWork()).toEqual({ ok: false, error: 'The copy in your account may still be there (your account has no sync plan now), so the profile stays on this device. You can try again.' });
    expect(hasWork()).toBe(true);
    expect(store.getState().phase).toBe('needs-plan');
    // The question now says that the account's copy stays; a second yes deletes it on this device
    expect(await removeWork()).toEqual({ ok: true });
    expect(hasWork()).toBe(false);
    expect(asked).toBe(1);
  });

  it('deleting a profile that fails for another reason keeps it too, and syncing goes on', async () => {
    const { store, removeWork, hasWork } = await withSecondProfile();
    fake.remove = async () => { throw new Error('The request timed out.'); };
    expect((await removeWork()).ok).toBe(false);
    expect(hasWork()).toBe(true);
    expect(store.getState().phase).toBe('idle');
  });

  it('signing out while a profile is being deleted: a late "no plan" answer does not bring the account back', async () => {
    const { store, NoPlanError, removeWork } = await withSecondProfile();
    let fail: (error: Error) => void = () => {};
    fake.remove = () => new Promise((_, reject) => { fail = reject; });
    const pending = removeWork();
    expect(await store.getState().signOut('local')).toBeNull();
    fail(new NoPlanError());
    expect((await pending).ok).toBe(false);
    expect(store.getState().phase).toBe('signed-out');
  });

  it('signing out while the lookup is still waiting leaves the person signed out when the answer arrives', async () => {
    let release: (value: RpcAnswer) => void = () => {};
    fake.rpc = () => new Promise<RpcAnswer>((resolve) => { release = resolve; });
    const { store, signIn } = await boot();
    const pending = signIn();
    await vi.advanceTimersByTimeAsync(0);
    expect(await store.getState().signOut('local')).toBeNull();
    release({ data: false, error: null });
    await pending;
    await vi.advanceTimersByTimeAsync(0);
    expect(store.getState().phase).toBe('signed-out');
    expect(store.getState().identity).toBeNull();
  });
});

describe('the profile limit while the app is finding out who is signed in', () => {
  const add = async (names: string[]) => {
    const { useProfileStore } = await import('./profileStore.ts');
    return names.map((name) => useProfileStore.getState().create(name, '#2563eb').ok);
  };

  it('someone with a plan is not refused while the plan is still being looked up', async () => {
    let release: (value: RpcAnswer) => void = () => {};
    fake.rpc = () => new Promise<RpcAnswer>((resolve) => { release = resolve; });
    const { store, signIn } = await boot();
    await signIn();
    expect(store.getState().identity).toBeNull();
    expect(await add(['Work', 'Garden'])).toEqual([true, true]);
    release({ data: true, error: null });
    await vi.advanceTimersByTimeAsync(0);
    expect(store.getState()).toMatchObject({ phase: 'idle', checking: false });
    expect(await add(['Club'])).toEqual([true]);
  });

  it('signed out and without a plan: 2 profiles, once that is known', async () => {
    const { store, signIn } = await boot();
    expect(store.getState().checking).toBe(true);
    fake.listener!('INITIAL_SESSION', null);
    await vi.advanceTimersByTimeAsync(0);
    expect(store.getState().checking).toBe(false);
    expect(await add(['Work', 'Garden'])).toEqual([true, false]);
    fake.rpc = answer({ data: false, error: null });
    await signIn();
    expect(store.getState()).toMatchObject({ phase: 'needs-plan', checking: false });
    expect(await add(['Garden'])).toEqual([false]);
  });
});

describe('the list of profiles in the account', () => {
  it('says when it could not be confirmed as whole, and syncing goes on', async () => {
    fake.complete = false;
    const { store, signIn } = await boot();
    const { useToastStore } = await import('./toastStore.ts');
    const warn = vi.spyOn(useToastStore.getState(), 'showWarning');
    await signIn();
    expect(warn).toHaveBeenCalledWith('Some profiles may be missing here', expect.stringContaining('could not confirm'));
    expect(store.getState().phase).toBe('idle');
  });

  it('"Sync now" shows that it is working while the list is still being read', async () => {
    const { store, signIn } = await boot();
    await signIn();
    let release: (rows: unknown[]) => void = () => {};
    fake.list = () => new Promise((resolve) => { release = resolve; });
    const pending = store.getState().syncNow();
    expect(store.getState().phase).toBe('syncing');
    release([]);
    await pending;
    expect(store.getState().phase).toBe('idle');
  });
});
