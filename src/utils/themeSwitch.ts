/** The class that turns colour transitions off while the theme changes (see index.css) */
export const THEME_SWITCHING_CLASS = 'theme-switching';

/** The part of the page element this needs; the real one is document.documentElement */
export type ThemeRoot = Pick<HTMLElement, 'classList' | 'offsetHeight'> & { style: Pick<CSSStyleDeclaration, 'colorScheme'> };

/**
 * Switches the page between light and dark: the `dark` class, which carries every colour of the app, and the browser's
 * own `color-scheme` (scrollbars, form controls). Every colour changes in this one step, and the many
 * `transition-colors` elements would otherwise fade from the old colour to the new one, passing through grey. So the
 * transitions are off for the one style update that carries the change, and back on straight after: hover and focus
 * fades still work.
 *
 * Robustness / pitfalls guarded against:
 * - Stale precondition: the page may already be in the wanted theme (the effect also runs on first load). The function
 *   compares both settings first and touches nothing when they match, so no work is done and nothing is left changed.
 *   Either one being off (a first load in light mode has the class right but no `color-scheme` yet) still gets set.
 * - Interruption: if anything throws between turning transitions off and on, they would stay off for good. The
 *   cleanup is in `finally`, so the class is always removed.
 * - Change not taking effect: transitions only start when the browser recomputes styles. Reading `offsetHeight` forces
 *   that recompute while the class is still on, so the switch is drawn without fades before the class is removed.
 * - Concurrent change: the steps run in one synchronous block, so nothing else can toggle the theme in between.
 */
export function setDarkClass(root: ThemeRoot, dark: boolean): void {
  const scheme = dark ? 'dark' : 'light';
  if (root.classList.contains('dark') === dark && root.style.colorScheme === scheme) return;
  root.classList.add(THEME_SWITCHING_CLASS);
  try {
    root.classList.toggle('dark', dark);
    root.style.colorScheme = scheme;
    void root.offsetHeight;
  } finally {
    root.classList.remove(THEME_SWITCHING_CLASS);
  }
}
