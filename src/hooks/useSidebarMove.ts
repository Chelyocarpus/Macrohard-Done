import { useEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent, type RefObject } from 'react';
import { useSidebarPrefsStore } from '../stores/sidebarPrefsStore.ts';
import { otherSide, type SidebarSide } from '../utils/sidebarPrefs.ts';
import { useDragEscape } from './useDragEscape.ts';

/** A press that moves less than this is a click */
const DRAG_START_PX = 6;
const SETTLE_MS = 180;

const sideAt = (x: number): SidebarSide => (x > document.documentElement.clientWidth / 2 ? 'right' : 'left');

/**
 * Moving the sidebar to the other side of the window by its grip: it follows the pointer, and letting go in the other
 * half puts it there. A click on the grip does the same without dragging (also the keyboard's way).
 *
 * `movable` says whether the grip is there at all. `target` is the side it would land on, or null while it is not being dragged.
 *
 * Robustness / pitfalls guarded against:
 * - A drag that ends in any other way than letting go (Escape, the system taking the pointer, the grip disappearing
 *   because the window became narrow, which the browser does not report to the grip: see `movable`; another window
 *   moving the sidebar) puts the sidebar back and saves nothing.
 * - The click a browser sends after a drag must not move the sidebar a second time. A drag the system took away sends
 *   none, so a key press (a click without a pointer, `detail` 0) always counts.
 * - A key that is held down must not make the sidebar jump back and forth.
 * - The shift is removed when the drag ends, also on unmount: a transform left behind would make every fixed panel
 *   inside the sidebar position itself against the sidebar instead of the window.
 * - A second finger or mouse button during a drag is ignored.
 */
export function useSidebarMove(sidebar: RefObject<HTMLElement | null>, movable: boolean) {
  const side = useSidebarPrefsStore((state) => state.side);
  const [target, setTarget] = useState<SidebarSide | null>(null);
  const drag = useRef<{ pointerId: number; startX: number; moved: boolean; dx: number } | null>(null);
  const wasDragged = useRef(false);

  /** How far its places on the two sides are apart */
  const distance = () => document.documentElement.clientWidth - (sidebar.current?.offsetWidth ?? 0);

  /** From where it was let go to where it belongs, in one short slide */
  const settle = (fromPx: number) => {
    const element = sidebar.current;
    if (!element) return;
    element.style.transform = '';
    if (fromPx === 0 || typeof element.animate !== 'function') return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    element.animate([{ transform: `translateX(${fromPx}px)` }, { transform: 'none' }], { duration: SETTLE_MS, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' });
  };

  const finish = (landOn: SidebarSide) => {
    const current = drag.current;
    drag.current = null;
    setTarget(null);
    if (!current?.moved) return;
    // What the sidebar has already covered no longer has to be drawn
    const covered = landOn === side ? 0 : side === 'left' ? distance() : -distance();
    settle(current.dx - covered);
    if (landOn !== side) useSidebarPrefsStore.getState().setSide(landOn);
  };
  const cancel = () => finish(side);
  useDragEscape(target !== null, cancel);
  useEffect(() => {
    if (!movable) return;
    const element = sidebar.current;
    return () => {
      drag.current = null;
      setTarget(null);
      if (element) element.style.transform = '';
    };
  }, [sidebar, movable, side]);

  const grip = {
    onPointerDown: (event: PointerEvent<HTMLElement>) => {
      if (event.button !== 0 || drag.current) return;
      wasDragged.current = false;
      event.currentTarget.setPointerCapture(event.pointerId);
      drag.current = { pointerId: event.pointerId, startX: event.clientX, moved: false, dx: 0 };
    },
    onPointerMove: (event: PointerEvent<HTMLElement>) => {
      const current = drag.current;
      if (!current || current.pointerId !== event.pointerId) return;
      const dx = event.clientX - current.startX;
      if (!current.moved && Math.abs(dx) < DRAG_START_PX) return;
      current.moved = true;
      wasDragged.current = true;
      // It can't leave the window: only towards the other side, and no further than its place there
      current.dx = side === 'left' ? Math.min(Math.max(0, dx), distance()) : Math.max(Math.min(0, dx), -distance());
      if (sidebar.current) sidebar.current.style.transform = `translateX(${current.dx}px)`;
      setTarget(sideAt(event.clientX));
    },
    onPointerUp: (event: PointerEvent<HTMLElement>) => {
      if (drag.current?.pointerId !== event.pointerId) return;
      finish(drag.current.moved ? sideAt(event.clientX) : side); // from the event: the last move may not be drawn yet
    },
    onPointerCancel: cancel,
    onLostPointerCapture: () => { if (drag.current) cancel(); },
    onKeyDown: (event: KeyboardEvent<HTMLElement>) => {
      if (event.repeat && event.key === 'Enter') event.preventDefault();
    },
    onClick: (event: MouseEvent<HTMLElement>) => {
      const afterDrag = wasDragged.current && event.detail !== 0;
      wasDragged.current = false;
      if (afterDrag) return;
      useSidebarPrefsStore.getState().setSide(otherSide(side));
    },
  };

  return { side, target, grip };
}
