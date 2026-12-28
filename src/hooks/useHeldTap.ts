import { useEffect, useRef } from 'react';
import type { DragEndEvent, DragMoveEvent, DragStartEvent } from '@dnd-kit/core';

/** A finger that strays less than this from where it was put down has not moved (the same as for starting a drag) */
const STILL_PX = 8;

interface HeldTouch {
  moved: boolean;
  menuOpened: boolean;
  /** Stops listening */
  end: AbortController;
}

/**
 * Tells a slow tap from a drag. On a touch screen a row is picked up by holding it for a moment, and the drag library then
 * swallows the tap. So a finger that rests a little too long on a row, and is lifted without moving, would do nothing.
 *
 * Call `start`, `move` and `cancel` from the drag's own handlers. `end` says whether the drag was only a slow tap; the
 * caller then opens the row instead of dropping it.
 *
 * Robustness / pitfalls guarded against:
 * - Moved and brought back: a drag that changed its mind, not a tap.
 * - Held so long that the row's menu opened (Android): the menu is the answer, the row does not open as well. A long
 *   press that opened no menu still counts as a tap.
 * - The browser's own click arriving late, after the library stopped swallowing it: it is switched off for this touch,
 *   or a group would fold and unfold again.
 * - A drag with the mouse is never a tap: the mouse only starts one by moving.
 * - Nothing is left listening after the drag ends, is cancelled, or the component goes away.
 */
export function useHeldTap() {
  const held = useRef<HeldTouch | null>(null);
  const cancel = () => {
    held.current?.end.abort();
    held.current = null;
  };
  useEffect(() => cancel, []);

  return {
    start: ({ activatorEvent }: DragStartEvent) => {
      cancel();
      if (activatorEvent.type !== 'touchstart') return;
      const touch: HeldTouch = { moved: false, menuOpened: false, end: new AbortController() };
      const { signal } = touch.end;
      window.addEventListener('touchend', (event) => { if (event.cancelable) event.preventDefault(); }, { capture: true, passive: false, signal });
      // A row that opens its menu stops the event there, so it only gets back up to the window when no menu took it
      window.addEventListener('contextmenu', () => { touch.menuOpened = true; }, { capture: true, signal });
      window.addEventListener('contextmenu', () => { touch.menuOpened = false; }, { signal });
      held.current = touch;
    },
    move: ({ delta }: DragMoveEvent) => {
      if (held.current && Math.hypot(delta.x, delta.y) > STILL_PX) held.current.moved = true;
    },
    end: ({ delta }: DragEndEvent) => {
      const touch = held.current;
      cancel();
      return !!touch && !touch.moved && !touch.menuOpened && Math.hypot(delta.x, delta.y) <= STILL_PX;
    },
    cancel,
  };
}
