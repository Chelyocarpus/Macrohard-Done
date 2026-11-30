import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { useInstallStore } from './installStore.ts';
import { INSTALL_HINT_KEY } from '../utils/installPrompt.ts';

/** A stand-in for the browser's install event */
function fakeInstallEvent(options: { outcome?: 'accepted' | 'dismissed'; rejectPrompt?: boolean } = {}) {
  const event = new Event('beforeinstallprompt', { cancelable: true }) as Event & {
    prompt: ReturnType<typeof vi.fn>;
    userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
  };
  event.prompt = vi.fn(() => (options.rejectPrompt ? Promise.reject(new Error('not allowed')) : Promise.resolve()));
  event.userChoice = Promise.resolve({ outcome: options.outcome ?? 'accepted' });
  return event;
}

class FakeLocalStorage {
  data = new Map<string, string>();
  failWrites = false;
  getItem(key: string) { return this.data.get(key) ?? null; }
  setItem(key: string, value: string) {
    if (this.failWrites) throw new Error('quota exceeded');
    this.data.set(key, value);
  }
  removeItem(key: string) { this.data.delete(key); }
}

const fakeWindow = new EventTarget();
const listenersAdded: string[] = [];
const realAdd = fakeWindow.addEventListener.bind(fakeWindow);
fakeWindow.addEventListener = ((type: string, ...rest: [EventListenerOrEventListenerObject | null, ...unknown[]]) => {
  listenersAdded.push(type);
  return realAdd(type, ...(rest as [EventListenerOrEventListenerObject | null]));
}) as typeof fakeWindow.addEventListener;
let fake: FakeLocalStorage;

beforeAll(() => {
  vi.stubGlobal('window', fakeWindow);
  useInstallStore.getState().init();
  useInstallStore.getState().init(); // a second call must not add a second set of listeners
});

afterAll(() => {
  vi.unstubAllGlobals();
});

beforeEach(() => {
  fake = new FakeLocalStorage();
  vi.stubGlobal('localStorage', fake);
  useInstallStore.setState({ promptEvent: null, standalone: false, installedHere: false, hintHidden: false, busy: false, notice: null });
});

describe('install store', () => {
  it('starts listening once, however often init is called', () => {
    // beforeinstallprompt and appinstalled; matchMedia is not there in this fake window
    expect([...listenersAdded].sort()).toEqual(['appinstalled', 'beforeinstallprompt']);
  });

  it('keeps the browser\'s install event for our own button and stops the browser\'s automatic bar', () => {
    const event = fakeInstallEvent();
    fakeWindow.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    expect(useInstallStore.getState().promptEvent).toBe(event);
  });

  it('opens the install window once, uses the event up, and reports that it was started', async () => {
    const event = fakeInstallEvent();
    useInstallStore.setState({ promptEvent: event as never });
    await useInstallStore.getState().install();
    expect(event.prompt).toHaveBeenCalledTimes(1);
    const state = useInstallStore.getState();
    expect(state.promptEvent).toBeNull();
    expect(state.busy).toBe(false);
    expect(state.installedHere).toBe(false); // only the browser's "appinstalled" proves it is installed
    expect(state.notice?.kind).toBe('ok');
  });

  it('ignores a second press while the window is open (and a press with no event)', async () => {
    const event = fakeInstallEvent();
    useInstallStore.setState({ promptEvent: event as never });
    await Promise.all([useInstallStore.getState().install(), useInstallStore.getState().install()]);
    expect(event.prompt).toHaveBeenCalledTimes(1);

    await useInstallStore.getState().install(); // the event is gone now
    expect(event.prompt).toHaveBeenCalledTimes(1);
  });

  it('ignores a press while the window is open even when the browser has sent a fresh event meanwhile', async () => {
    const first = fakeInstallEvent();
    let answer: (value: { outcome: 'accepted' | 'dismissed' }) => void = () => {};
    first.userChoice = new Promise((resolve) => { answer = resolve; }); // the window stays open
    useInstallStore.setState({ promptEvent: first as never });
    const pressing = useInstallStore.getState().install();

    const second = fakeInstallEvent();
    fakeWindow.dispatchEvent(second); // a new event arrives while the first window is still open
    await useInstallStore.getState().install();
    expect(second.prompt).not.toHaveBeenCalled(); // only `busy` stops this press

    answer({ outcome: 'dismissed' });
    await pressing;
    expect(first.prompt).toHaveBeenCalledTimes(1);
    expect(useInstallStore.getState().busy).toBe(false);
  });

  it('says so, without reporting an install, when the person declines', async () => {
    useInstallStore.setState({ promptEvent: fakeInstallEvent({ outcome: 'dismissed' }) as never });
    await useInstallStore.getState().install();
    const state = useInstallStore.getState();
    expect(state.notice?.kind).toBe('warning');
    expect(state.installedHere).toBe(false);
    expect(state.promptEvent).toBeNull();
  });

  it('reports an error, and frees the button, when the browser refuses to open the window', async () => {
    useInstallStore.setState({ promptEvent: fakeInstallEvent({ rejectPrompt: true }) as never });
    await useInstallStore.getState().install();
    const state = useInstallStore.getState();
    expect(state.notice?.kind).toBe('error');
    expect(state.busy).toBe(false);
    expect(state.installedHere).toBe(false);
  });

  it('knows the app is installed when the browser says so, and drops any unused event', () => {
    useInstallStore.setState({ promptEvent: fakeInstallEvent() as never });
    fakeWindow.dispatchEvent(new Event('appinstalled'));
    const state = useInstallStore.getState();
    expect(state.installedHere).toBe(true);
    expect(state.promptEvent).toBeNull();
    expect(state.notice?.kind).toBe('ok');
  });

  it('keeps the reminder hidden for 30 days after "Not now"', () => {
    useInstallStore.getState().hideHint();
    expect(useInstallStore.getState().hintHidden).toBe(true);
    expect(Number(fake.data.get(INSTALL_HINT_KEY))).toBeGreaterThan(Date.now());
  });

  it('still hides the reminder for this visit when the choice cannot be saved', () => {
    fake.failWrites = true;
    useInstallStore.getState().hideHint();
    expect(useInstallStore.getState().hintHidden).toBe(true);
    expect(fake.data.size).toBe(0);
  });
});
