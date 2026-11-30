import { describe, expect, it } from 'vitest';
import { THEME_SWITCHING_CLASS, setDarkClass, type ThemeRoot } from './themeSwitch.ts';

type Flush = { classes: string[]; colorScheme: string };

/** A stand-in for the page element that records how it looked each time the browser would recompute styles */
function fakeRoot(initial: { classes?: string[]; colorScheme?: string } = {}, onFlush?: () => void) {
  const classes = new Set(initial.classes ?? []);
  const style = { colorScheme: initial.colorScheme ?? '' };
  const flushes: Flush[] = [];
  const root = {
    classList: {
      contains: (name: string) => classes.has(name),
      add: (name: string) => { classes.add(name); },
      remove: (name: string) => { classes.delete(name); },
      toggle: (name: string, force?: boolean) => {
        const on = force ?? !classes.has(name);
        if (on) classes.add(name); else classes.delete(name);
        return on;
      },
    },
    style,
    get offsetHeight() {
      flushes.push({ classes: [...classes].sort(), colorScheme: style.colorScheme });
      onFlush?.();
      return 0;
    },
  };
  return { root: root as unknown as ThemeRoot, classes, style, flushes };
}

describe('setDarkClass', () => {
  it('turns dark on, with transitions off while the change is drawn and back on after', () => {
    const { root, classes, style, flushes } = fakeRoot({ colorScheme: 'light' });
    setDarkClass(root, true);
    // The one style update that carries the change sees both settings changed and transitions off
    expect(flushes).toEqual([{ classes: ['dark', THEME_SWITCHING_CLASS], colorScheme: 'dark' }]);
    expect([...classes]).toEqual(['dark']);
    expect(style.colorScheme).toBe('dark');
  });

  it('turns dark off the same way', () => {
    const { root, classes, style, flushes } = fakeRoot({ classes: ['dark'], colorScheme: 'dark' });
    setDarkClass(root, false);
    expect(flushes).toEqual([{ classes: [THEME_SWITCHING_CLASS], colorScheme: 'light' }]);
    expect([...classes]).toEqual([]);
    expect(style.colorScheme).toBe('light');
  });

  it('does nothing when the page already has the wanted theme', () => {
    const dark = fakeRoot({ classes: ['dark'], colorScheme: 'dark' });
    setDarkClass(dark.root, true);
    expect(dark.flushes).toEqual([]);
    expect([...dark.classes]).toEqual(['dark']);

    const light = fakeRoot({ colorScheme: 'light' });
    setDarkClass(light.root, false);
    expect(light.flushes).toEqual([]);
    expect([...light.classes]).toEqual([]);
  });

  it('sets the browser colour scheme on first load, when the class is already right but the scheme is not set yet', () => {
    const { root, classes, style } = fakeRoot();
    setDarkClass(root, false);
    expect(style.colorScheme).toBe('light');
    expect([...classes]).toEqual([]);
  });

  it('keeps other classes on the page element', () => {
    const { root, classes } = fakeRoot({ classes: ['something-else'] });
    setDarkClass(root, true);
    expect([...classes].sort()).toEqual(['dark', 'something-else']);
  });

  it('always turns transitions back on, even if the update throws', () => {
    const { root, classes } = fakeRoot({}, () => { throw new Error('boom'); });
    expect(() => setDarkClass(root, true)).toThrow('boom');
    expect(classes.has(THEME_SWITCHING_CLASS)).toBe(false);
  });
});
