import { describe, expect, it } from 'vitest';
import {
  INSTALL_HINT_KEY,
  INSTALL_HINT_SNOOZE_MS,
  detectInstallDevice,
  installKind,
  isInstallHintSnoozed,
  isRunningInstalled,
  snoozeInstallHint,
} from './installPrompt.ts';

const IPHONE_SAFARI = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1';
const IPHONE_CHROME = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/123.0.6312.52 Mobile/15E148 Safari/604.1';
const IPHONE_WEBVIEW = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 300.0';
const MAC_SAFARI = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15';
const ANDROID_CHROME = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/123.0.0.0 Mobile Safari/537.36';

describe('detectInstallDevice', () => {
  it('recognises Safari on an iPhone', () => {
    expect(detectInstallDevice({ userAgent: IPHONE_SAFARI, platform: 'iPhone', maxTouchPoints: 5 })).toEqual({ ios: true, iosSafari: true });
  });

  it('recognises other browsers on an iPhone as iOS but not Safari', () => {
    expect(detectInstallDevice({ userAgent: IPHONE_CHROME, platform: 'iPhone', maxTouchPoints: 5 })).toEqual({ ios: true, iosSafari: false });
  });

  it('does not treat an app\'s built-in browser as Safari', () => {
    expect(detectInstallDevice({ userAgent: IPHONE_WEBVIEW, platform: 'iPhone', maxTouchPoints: 5 })).toEqual({ ios: true, iosSafari: false });
  });

  it('recognises an iPad that says it is a Mac (touch screen on MacIntel)', () => {
    expect(detectInstallDevice({ userAgent: MAC_SAFARI, platform: 'MacIntel', maxTouchPoints: 5 })).toEqual({ ios: true, iosSafari: true });
  });

  it('does not mistake a real Mac (no touch screen) for an iPad', () => {
    expect(detectInstallDevice({ userAgent: MAC_SAFARI, platform: 'MacIntel', maxTouchPoints: 0 })).toEqual({ ios: false, iosSafari: false });
  });

  it('does not treat Android as iOS', () => {
    expect(detectInstallDevice({ userAgent: ANDROID_CHROME, platform: 'Linux armv81', maxTouchPoints: 5 })).toEqual({ ios: false, iosSafari: false });
  });

  it('gives "not iOS" when nothing is known', () => {
    expect(detectInstallDevice({})).toEqual({ ios: false, iosSafari: false });
    expect(detectInstallDevice({ userAgent: 5 as never, platform: null as never, maxTouchPoints: 'x' as never })).toEqual({ ios: false, iosSafari: false });
  });
});

describe('installKind', () => {
  const ios = { ios: true, iosSafari: true };
  const iosOther = { ios: true, iosSafari: false };
  const other = { ios: false, iosSafari: false };

  it('prefers "installed" over everything', () => {
    expect(installKind({ installed: true, canPrompt: true, device: ios })).toBe('installed');
  });

  it('uses the browser\'s install event whenever there is one', () => {
    expect(installKind({ installed: false, canPrompt: true, device: other })).toBe('prompt');
    expect(installKind({ installed: false, canPrompt: true, device: iosOther })).toBe('prompt');
  });

  it('gives written steps on iOS, and says which kind', () => {
    expect(installKind({ installed: false, canPrompt: false, device: ios })).toBe('ios-safari');
    expect(installKind({ installed: false, canPrompt: false, device: iosOther })).toBe('ios-other');
  });

  it('points elsewhere at the browser\'s own menu', () => {
    expect(installKind({ installed: false, canPrompt: false, device: other })).toBe('manual');
  });
});

describe('isRunningInstalled', () => {
  const media = (...matching: string[]) => (query: string) => ({ matches: matching.some((mode) => query.includes(mode)) });

  it('is true for iOS\'s standalone flag', () => {
    expect(isRunningInstalled({ navigator: { standalone: true } })).toBe(true);
  });

  it('is true for the standalone display mode, and false in a browser tab', () => {
    expect(isRunningInstalled({ matchMedia: media('standalone') })).toBe(true);
    expect(isRunningInstalled({ matchMedia: media('browser') })).toBe(false);
  });

  it('is false for a browser tab shown full screen (F11), which must still be offered the install', () => {
    expect(isRunningInstalled({ matchMedia: media('fullscreen') })).toBe(false);
  });

  it('is false when nothing can be asked, or asking fails', () => {
    expect(isRunningInstalled({})).toBe(false);
    expect(isRunningInstalled({ navigator: { standalone: false } })).toBe(false);
    expect(isRunningInstalled({ matchMedia: () => { throw new Error('blocked'); } })).toBe(false);
  });
});

class FakeStorage {
  data = new Map<string, string>();
  failWrites = false;
  dropWrites = false;
  failReads = false;
  getItem(key: string) {
    if (this.failReads) throw new Error('blocked');
    return this.data.get(key) ?? null;
  }
  setItem(key: string, value: string) {
    if (this.failWrites) throw new Error('quota exceeded');
    if (!this.dropWrites) this.data.set(key, value);
  }
  removeItem(key: string) { this.data.delete(key); }
}

describe('"Not now" for the install reminder', () => {
  const NOW = 1_800_000_000_000;

  it('is not in effect before anything was saved', () => {
    expect(isInstallHintSnoozed(new FakeStorage(), NOW)).toBe(false);
  });

  it('hides the reminder for 30 days and no longer', () => {
    const store = new FakeStorage();
    expect(snoozeInstallHint(store, NOW)).toBe(true);
    expect(isInstallHintSnoozed(store, NOW + INSTALL_HINT_SNOOZE_MS - 1)).toBe(true);
    expect(isInstallHintSnoozed(store, NOW + INSTALL_HINT_SNOOZE_MS)).toBe(false);
  });

  it('pressing it again later restarts the 30 days from that moment, not from the first press', () => {
    const store = new FakeStorage();
    snoozeInstallHint(store, NOW);
    snoozeInstallHint(store, NOW + 1000);
    expect(store.getItem(INSTALL_HINT_KEY)).toBe(String(NOW + 1000 + INSTALL_HINT_SNOOZE_MS));
  });

  it('ignores a damaged value or one further away than 30 days (a wrong clock must not hide it for ever)', () => {
    const store = new FakeStorage();
    store.setItem(INSTALL_HINT_KEY, 'soon');
    expect(isInstallHintSnoozed(store, NOW)).toBe(false);
    store.setItem(INSTALL_HINT_KEY, String(NOW + INSTALL_HINT_SNOOZE_MS * 10));
    expect(isInstallHintSnoozed(store, NOW)).toBe(false);
  });

  it('reports false, without throwing, when storage refuses or drops the write', () => {
    const refusing = new FakeStorage();
    refusing.failWrites = true;
    expect(snoozeInstallHint(refusing, NOW)).toBe(false);
    const dropping = new FakeStorage();
    dropping.dropWrites = true;
    expect(snoozeInstallHint(dropping, NOW)).toBe(false);
  });

  it('treats unreadable storage as "not hidden"', () => {
    const store = new FakeStorage();
    store.failReads = true;
    expect(isInstallHintSnoozed(store, NOW)).toBe(false);
  });
});
