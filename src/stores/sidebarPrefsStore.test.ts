import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SIDEBAR_PREFS_KEY } from '../utils/sidebarPrefs.ts';

let data: Map<string, string>;
let failWrites: boolean;
let page: { width: string; resizing: boolean };
let tellOtherTab: (event: { key: string | null }) => void;

// The store reads the saved settings when it loads, so every test builds a fresh one
async function freshStore(saved?: object) {
  vi.resetModules();
  if (saved) data.set(SIDEBAR_PREFS_KEY, JSON.stringify(saved));
  const { useSidebarPrefsStore } = await import('./sidebarPrefsStore.ts');
  const { useToastStore } = await import('./toastStore.ts');
  return { store: useSidebarPrefsStore, toasts: () => useToastStore.getState().toasts };
}
const saved = () => JSON.parse(data.get(SIDEBAR_PREFS_KEY) ?? 'null');

beforeEach(() => {
  data = new Map();
  failWrites = false;
  page = { width: '', resizing: false };
  tellOtherTab = () => {};
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => { if (failWrites) throw new Error('quota'); data.set(key, value); },
    removeItem: (key: string) => { data.delete(key); },
  });
  vi.stubGlobal('document', { documentElement: {
    style: { setProperty: (_name: string, value: string) => { page.width = value; } },
    toggleAttribute: (_name: string, on: boolean) => { page.resizing = on; },
  } });
  vi.stubGlobal('window', { addEventListener: (type: string, listener: typeof tellOtherTab) => { if (type === 'storage') tellOtherTab = listener; } });
});
afterEach(() => { vi.unstubAllGlobals(); });

describe('sidebar settings store', () => {
  it('puts the saved width on the page when the app starts', async () => {
    const { store } = await freshStore({ side: 'right', width: 300 });
    expect(page.width).toBe('300px');
    expect(store.getState()).toMatchObject({ side: 'right', width: 300, resizing: false });
  });

  it('shows a preview without saving it, and saves it when the edge is let go', async () => {
    const { store } = await freshStore();
    store.getState().previewWidth(310);
    expect(page).toEqual({ width: '310px', resizing: true });
    expect(saved()).toBeNull();
    store.getState().setWidth(store.getState().width);
    expect(page).toEqual({ width: '310px', resizing: false });
    expect(saved()).toEqual({ side: 'left', width: 310 });
  });

  it('goes back to the saved width when the drag is cancelled', async () => {
    const { store } = await freshStore({ side: 'left', width: 300 });
    store.getState().previewWidth(210);
    store.getState().cancelResize();
    expect(page).toEqual({ width: '300px', resizing: false });
    expect(store.getState().width).toBe(300);
    expect(saved()).toEqual({ side: 'left', width: 300 });
  });

  it('moving the sidebar does not save an unfinished preview', async () => {
    const { store } = await freshStore({ side: 'left', width: 300 });
    store.getState().previewWidth(210);
    store.getState().setSide('right');
    expect(saved()).toEqual({ side: 'right', width: 300 });
    expect(page).toEqual({ width: '300px', resizing: false });
  });

  it('says so when the setting cannot be kept, and still uses it', async () => {
    const { store, toasts } = await freshStore();
    failWrites = true;
    store.getState().setSide('right');
    expect(store.getState().side).toBe('right');
    expect(toasts().map((toast) => toast.title)).toEqual(['Not saved']);
  });

  it('tries again when the same choice is made after a failed save', async () => {
    const { store, toasts } = await freshStore();
    failWrites = true;
    store.getState().setSide('right');
    expect(toasts()).toHaveLength(1);
    expect(saved()).toBeNull();
    failWrites = false;
    store.getState().setSide('right');
    expect(saved()).toEqual({ side: 'right', width: 260 });
  });

  it('follows another tab, but not while the edge is being dragged here', async () => {
    const { store } = await freshStore();
    data.set(SIDEBAR_PREFS_KEY, JSON.stringify({ side: 'right', width: 320 }));
    tellOtherTab({ key: SIDEBAR_PREFS_KEY });
    expect(store.getState()).toMatchObject({ side: 'right', width: 320 });
    expect(page.width).toBe('320px');

    store.getState().previewWidth(220);
    data.set(SIDEBAR_PREFS_KEY, JSON.stringify({ side: 'right', width: 280 }));
    tellOtherTab({ key: SIDEBAR_PREFS_KEY });
    expect(page).toEqual({ width: '220px', resizing: true });
    store.getState().cancelResize();
    expect(page.width).toBe('280px');
  });
});
