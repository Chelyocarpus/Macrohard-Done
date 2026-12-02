import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** A page address that can be changed by `replaceState`, like the real one */
function stubWindow(href: string, replaceState?: (state: unknown, title: string, url: string) => void) {
  const location = { href };
  const history = {
    state: null,
    replaceState: vi.fn((state: unknown, title: string, url: string) => {
      if (replaceState) replaceState(state, title, url);
      location.href = new URL(url, location.href).href;
    }),
  };
  vi.stubGlobal('window', { location, history });
  return { location, history };
}

// The module keeps the waiting request in a variable, so each test loads it fresh
async function freshModule() {
  vi.resetModules();
  return import('./launchRequest.ts');
}

describe('captureLaunchRequest', () => {
  beforeEach(() => { vi.spyOn(console, 'error').mockImplementation(() => {}); });
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it('keeps nothing and changes nothing for an ordinary address', async () => {
    const { history } = stubWindow('https://done.example/#/list/abc');
    const mod = await freshModule();
    mod.captureLaunchRequest();
    expect(mod.hasPendingLaunchRequest()).toBe(false);
    expect(history.replaceState).not.toHaveBeenCalled();
  });

  it('cleans the address first and then keeps the request, which can be taken once', async () => {
    const { history, location } = stubWindow('https://done.example/?shared_title=Buy%20milk');
    const mod = await freshModule();
    mod.captureLaunchRequest();
    expect(history.replaceState).toHaveBeenCalledTimes(1);
    expect(location.href).toBe('https://done.example/');
    expect(mod.hasPendingLaunchRequest()).toBe(true);
    expect(mod.takeLaunchRequest()).toEqual({ kind: 'add-task', source: 'share', title: 'Buy milk' });
    expect(mod.takeLaunchRequest()).toBeNull();
    expect(mod.hasPendingLaunchRequest()).toBe(false);
  });

  it('does not repeat a request when the page is loaded again from the cleaned address', async () => {
    const { location } = stubWindow('https://done.example/#/add?title=Once');
    let mod = await freshModule();
    mod.captureLaunchRequest();
    expect(mod.takeLaunchRequest()).toEqual({ kind: 'add-task', source: 'link', title: 'Once' });

    // A reload: a new page with the address as it was left
    stubWindow(location.href);
    mod = await freshModule();
    mod.captureLaunchRequest();
    expect(mod.hasPendingLaunchRequest()).toBe(false);
  });

  it('opens the add bar for #/add', async () => {
    stubWindow('https://done.example/#/add');
    const mod = await freshModule();
    mod.captureLaunchRequest();
    expect(mod.takeLaunchRequest()).toEqual({ kind: 'new-task' });
  });

  it('still carries out the request when the address can not be changed', async () => {
    stubWindow('https://done.example/#/add?title=Still', () => { throw new Error('SecurityError'); });
    const mod = await freshModule();
    mod.captureLaunchRequest();
    expect(mod.takeLaunchRequest()).toEqual({ kind: 'add-task', source: 'link', title: 'Still' });
  });

  it('keeps a request that was not carried out yet when called a second time', async () => {
    const { location } = stubWindow('https://done.example/#/add?title=Keep');
    const mod = await freshModule();
    mod.captureLaunchRequest();
    expect(location.href).toBe('https://done.example/');
    mod.captureLaunchRequest(); // nothing in the address any more
    expect(mod.takeLaunchRequest()).toEqual({ kind: 'add-task', source: 'link', title: 'Keep' });
  });
});
