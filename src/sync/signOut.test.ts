import { describe, expect, it } from 'vitest';
import { GLOBAL_OFFLINE_MESSAGE, OWN_SIGN_OUT_WINDOW_MS, performSignOut, shouldExplainSignOut, STILL_SIGNED_IN_MESSAGE, type SignOutDeps, type SignOutScope } from './signOut.ts';

/** A client that behaves like the real one: `local` removes the session before the request, `global` only when the server agrees */
function setup(opts: { serverFails?: boolean; throws?: boolean; keepsSession?: boolean; sessionCheckThrows?: boolean; online?: boolean; clientFails?: boolean } = {}) {
  const state = { session: true, calls: [] as SignOutScope[] };
  const deps: SignOutDeps = {
    online: () => opts.online ?? true,
    getClient: async () => {
      if (opts.clientFails) throw new Error('chunk failed');
      return {
        auth: {
          signOut: async ({ scope }) => {
            state.calls.push(scope);
            if (scope === 'local' && !opts.keepsSession) state.session = false;
            if (opts.throws) throw new TypeError('Failed to fetch');
            if (opts.serverFails) return { error: { message: 'network' } };
            if (scope === 'global') state.session = false;
            return { error: null };
          },
          getSession: async () => {
            if (opts.sessionCheckThrows) throw new Error('storage');
            return { data: { session: state.session ? {} : null } };
          },
        },
      };
    },
  };
  return { deps, state };
}

describe('signing out of this device (local)', () => {
  it('asks for the local scope explicitly (never the client default, which signs out every device)', async () => {
    const { deps, state } = setup();
    expect(await performSignOut(deps, 'local')).toEqual({ done: true, serverRevoked: true });
    expect(state.calls).toEqual(['local']);
  });

  it('still signs out when the server cannot be told (failed request, thrown error), and says the server was not told', async () => {
    for (const opts of [{ serverFails: true }, { throws: true }]) {
      const { deps, state } = setup(opts);
      expect(await performSignOut(deps, 'local')).toEqual({ done: true, serverRevoked: false });
      expect(state.session).toBe(false);
    }
  });

  it('works offline: the device is signed out, the server call is only a best effort', async () => {
    const { deps, state } = setup({ online: false });
    expect(await performSignOut(deps, 'local')).toMatchObject({ done: true });
    expect(state.session).toBe(false);
  });

  it('does not claim to be signed out when a session is still there', async () => {
    const { deps } = setup({ keepsSession: true, serverFails: true });
    expect(await performSignOut(deps, 'local')).toEqual({ done: false, message: STILL_SIGNED_IN_MESSAGE });
  });

  it('a client that cannot load, or a session check that throws, is a message and "not done"', async () => {
    expect(await performSignOut(setup({ clientFails: true }).deps, 'local')).toEqual({ done: false, message: STILL_SIGNED_IN_MESSAGE });
    expect(await performSignOut(setup({ sessionCheckThrows: true }).deps, 'local')).toEqual({ done: false, message: STILL_SIGNED_IN_MESSAGE });
  });
});

describe('signing out of all devices (global)', () => {
  it('asks for the global scope and reports done', async () => {
    const { deps, state } = setup();
    expect(await performSignOut(deps, 'global')).toEqual({ done: true, serverRevoked: true });
    expect(state.calls).toEqual(['global']);
  });

  it('offline: says so, asks the server nothing, and stays signed in', async () => {
    const { deps, state } = setup({ online: false });
    expect(await performSignOut(deps, 'global')).toEqual({ done: false, message: GLOBAL_OFFLINE_MESSAGE });
    expect(state.calls).toEqual([]);
    expect(state.session).toBe(true);
  });

  it('a failed or lost request leaves the person signed in and says so, never "signed out"', async () => {
    for (const opts of [{ serverFails: true }, { throws: true }]) {
      const { deps, state } = setup(opts);
      const result = await performSignOut(deps, 'global');
      expect(result).toMatchObject({ done: false });
      expect(state.session).toBe(true);
    }
  });

  it('can be pressed again after a failure', async () => {
    const first = setup({ serverFails: true });
    expect((await performSignOut(first.deps, 'global')).done).toBe(false);
    const second = setup();
    expect((await performSignOut(second.deps, 'global')).done).toBe(true);
  });
});

describe('explaining a sign-out the person did not ask for', () => {
  const now = 100_000;
  it('explains a sign-out nobody asked for (expired session, another window, another device)', () => {
    expect(shouldExplainSignOut({ wasSignedIn: true, now, ownSignOutAt: null })).toBe(true);
    expect(shouldExplainSignOut({ wasSignedIn: true, now, ownSignOutAt: now - OWN_SIGN_OUT_WINDOW_MS - 1 })).toBe(true);
  });
  it('stays quiet for the person\'s own sign-out, and when nobody was signed in', () => {
    expect(shouldExplainSignOut({ wasSignedIn: true, now, ownSignOutAt: now - 500 })).toBe(false);
    expect(shouldExplainSignOut({ wasSignedIn: false, now, ownSignOutAt: null })).toBe(false);
  });
  it('stays quiet while your own sign-out is still running, however long it takes', () => {
    expect(shouldExplainSignOut({ wasSignedIn: true, now, ownSignOutAt: now - OWN_SIGN_OUT_WINDOW_MS * 5, ownSignOutRunning: true })).toBe(false);
  });
  it('a clock that went backwards does not hide a real sign-out', () => {
    expect(shouldExplainSignOut({ wasSignedIn: true, now, ownSignOutAt: now + 5_000 })).toBe(true);
  });
});
