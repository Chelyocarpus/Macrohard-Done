/**
 * Page layout by window width (the UI spec's three layouts). Pure, so it can be unit-tested; the hook
 * `useLayoutMode` in hooks/useMediaQuery.ts uses the same numbers through media queries.
 *
 * - wide   (1100px and up): sidebar, list and a permanent 360px details pane side by side.
 * - medium (700 to 1099px): the sidebar shrinks to icons and the details open over the list.
 * - narrow (under 700px):   one screen at a time: Lists, then a list, with the details as a bottom sheet.
 */
import { SIDEBAR_DEFAULT_WIDTH, type SidebarSide } from './sidebarPrefs.ts';

export type LayoutMode = 'wide' | 'medium' | 'narrow';

export const WIDE_MIN_WIDTH = 1100;
export const MEDIUM_MIN_WIDTH = 700;

export const SIDEBAR_ICON_WIDTH = 64;
export const DETAIL_PANE_WIDTH = 360;
/** The labelled sidebar's width, which the person can change (stores/sidebarPrefsStore.ts puts it on the page) */
export const SIDEBAR_WIDTH_CSS = `var(--sidebar-width, ${SIDEBAR_DEFAULT_WIDTH}px)`;

export function layoutModeForWidth(width: number): LayoutMode {
  if (!Number.isFinite(width)) return 'wide'; // unknown width: the desktop layout is the safe default
  if (width >= WIDE_MIN_WIDTH) return 'wide';
  if (width >= MEDIUM_MIN_WIDTH) return 'medium';
  return 'narrow';
}

/**
 * Whether the sidebar shows only icons. On a wide screen that is the person's choice; on a medium one
 * it is always so (there is no room); on a narrow one the sidebar is the full-screen Lists screen and
 * always shows labels.
 */
export function isSidebarCollapsed(mode: LayoutMode, storedCollapsed: boolean): boolean {
  if (mode === 'narrow') return false;
  if (mode === 'medium') return true;
  return storedCollapsed;
}

/**
 * Space the page content leaves free for the fixed sidebar and, on the other side, the permanent details pane.
 * CSS lengths, not numbers: the sidebar's width is a variable of the page.
 */
export function contentInsets(mode: LayoutMode, storedCollapsed: boolean, detailPaneOpen: boolean, side: SidebarSide = 'left'): { left: string; right: string } {
  if (mode === 'narrow') return { left: '0px', right: '0px' };
  const sidebar = isSidebarCollapsed(mode, storedCollapsed) ? `${SIDEBAR_ICON_WIDTH}px` : SIDEBAR_WIDTH_CSS;
  const details = mode === 'wide' && detailPaneOpen ? `${DETAIL_PANE_WIDTH}px` : '0px';
  return side === 'left' ? { left: sidebar, right: details } : { left: details, right: sidebar };
}

/**
 * Distance of the messages from the bottom of the screen. Normally above the "Add a task" button, and above the chips and
 * help it shows while typing (`trayHeight`, with the bar's second line if it has one); with a bottom sheet open, above the sheet's footer (its measured height) plus
 * the device's bottom inset and a little space.
 */
export function toastBottom(sheetFooterHeight: number, trayHeight = 0): string {
  if (sheetFooterHeight > 0) return `calc(env(safe-area-inset-bottom, 0px) + ${sheetFooterHeight}px + 0.75rem)`;
  // The usual 4.5rem, plus the 0.5rem gap (gap-2) between the chips and the bar in FloatingActionButton.tsx
  if (trayHeight > 0) return `calc(max(1rem, env(safe-area-inset-bottom)) + 5rem + ${trayHeight}px)`;
  return 'calc(max(1rem, env(safe-area-inset-bottom)) + 4.5rem)';
}
