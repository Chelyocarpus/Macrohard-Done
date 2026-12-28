import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SIDEBAR_PREFS, SIDEBAR_DEFAULT_WIDTH, SIDEBAR_MAX_WIDTH, SIDEBAR_MIN_WIDTH, SIDEBAR_PREFS_KEY,
  clampSidebarWidth, parseSidebarPrefs, readSidebarPrefs, resizedWidth, writeSidebarPrefs,
} from './sidebarPrefs.ts';

const fakeStorage = (text: string | null = null) => {
  let value = text;
  return { getItem: () => value, setItem: (_key: string, next: string) => { value = next; }, removeItem: () => { value = null; } };
};

describe('clampSidebarWidth', () => {
  it('keeps the width inside its limits, as whole pixels', () => {
    expect(clampSidebarWidth(SIDEBAR_MIN_WIDTH - 1)).toBe(SIDEBAR_MIN_WIDTH);
    expect(clampSidebarWidth(SIDEBAR_MIN_WIDTH)).toBe(SIDEBAR_MIN_WIDTH);
    expect(clampSidebarWidth(SIDEBAR_MAX_WIDTH + 1)).toBe(SIDEBAR_MAX_WIDTH);
    expect(clampSidebarWidth(250.6)).toBe(251);
  });
  it('gives the usual width for anything that is not a number', () => {
    for (const value of [undefined, null, '300', NaN, Infinity, {}]) expect(clampSidebarWidth(value)).toBe(SIDEBAR_DEFAULT_WIDTH);
  });
});

describe('resizedWidth', () => {
  it('grows towards the tasks, whichever side the sidebar is on', () => {
    expect(resizedWidth(260, 30, 'left')).toBe(290);
    expect(resizedWidth(260, -30, 'left')).toBe(230);
    expect(resizedWidth(260, 30, 'right')).toBe(230);
    expect(resizedWidth(260, -30, 'right')).toBe(290);
  });
});

describe('saved sidebar settings', () => {
  it('repairs each damaged setting on its own', () => {
    expect(parseSidebarPrefs({ side: 'right', width: 'wide' })).toEqual({ side: 'right', width: SIDEBAR_DEFAULT_WIDTH });
    expect(parseSidebarPrefs({ side: 'top', width: 300 })).toEqual({ side: 'left', width: 300 });
    for (const value of [null, [], 'x', 3]) expect(parseSidebarPrefs(value)).toEqual(DEFAULT_SIDEBAR_PREFS);
  });
  it('reads back what it wrote, and gives the defaults for text it cannot read', () => {
    const storage = fakeStorage();
    expect(writeSidebarPrefs(storage, { side: 'right', width: 9999 })).toBe(true);
    expect(readSidebarPrefs(storage)).toEqual({ side: 'right', width: SIDEBAR_MAX_WIDTH });
    expect(readSidebarPrefs(fakeStorage('{broken'))).toEqual(DEFAULT_SIDEBAR_PREFS);
    expect(SIDEBAR_PREFS_KEY).toBe('todo-clone-sidebar');
  });
  it('says so when the browser refuses or drops the write', () => {
    expect(writeSidebarPrefs({ ...fakeStorage(), setItem: () => { throw new Error('quota'); } }, DEFAULT_SIDEBAR_PREFS)).toBe(false);
    expect(writeSidebarPrefs({ ...fakeStorage(), setItem: () => {} }, DEFAULT_SIDEBAR_PREFS)).toBe(false);
  });
});
