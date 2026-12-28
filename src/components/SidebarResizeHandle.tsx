import { useEffect, useRef, type KeyboardEvent, type PointerEvent } from 'react';
import { useDragEscape } from '../hooks/useDragEscape.ts';
import { useSidebarPrefsStore } from '../stores/sidebarPrefsStore.ts';
import { SIDEBAR_DEFAULT_WIDTH, SIDEBAR_MAX_WIDTH, SIDEBAR_MIN_WIDTH, resizedWidth } from '../utils/sidebarPrefs.ts';
import { cn } from '../utils/cn.ts';

/** How far one press of an arrow key moves the edge */
const KEY_STEP = 16;

/**
 * The sidebar's inner edge: drag it to make the sidebar wider or narrower, double-click it for the usual width.
 * Keyboard: the arrow keys move it, Home and End go to the narrowest and widest.
 *
 * Robustness / pitfalls guarded against:
 * - A drag that ends in any other way than letting go (Escape, the system taking the pointer, the window becoming too
 *   narrow for this sidebar, another window moving the sidebar to the other side) goes back to the saved width; only letting go saves.
 * - The pointer leaving the thin edge or the window: it is captured, so the edge keeps following it.
 * - A second finger or mouse button during a drag is ignored.
 * - The width stays inside its limits (`resizedWidth`), measured from where the drag began, so the edge does not drift
 *   away from the pointer after it was pushed past a limit.
 */
export function SidebarResizeHandle() {
  const side = useSidebarPrefsStore((state) => state.side);
  const width = useSidebarPrefsStore((state) => state.width);
  const resizing = useSidebarPrefsStore((state) => state.resizing);
  const drag = useRef<{ pointerId: number; startX: number; startWidth: number } | null>(null);

  const cancel = () => {
    if (!drag.current) return;
    drag.current = null;
    useSidebarPrefsStore.getState().cancelResize();
  };
  useDragEscape(resizing, cancel);
  useEffect(() => () => {
    drag.current = null;
    useSidebarPrefsStore.getState().cancelResize();
  }, [side]);

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || drag.current) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { pointerId: event.pointerId, startX: event.clientX, startWidth: width };
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const { current } = drag;
    if (!current || current.pointerId !== event.pointerId) return;
    if (event.clientX === current.startX && !resizing) return; // pressed, not moved yet
    useSidebarPrefsStore.getState().previewWidth(resizedWidth(current.startWidth, event.clientX - current.startX, side));
  };
  const onPointerUp = (event: PointerEvent<HTMLDivElement>) => {
    if (drag.current?.pointerId !== event.pointerId) return;
    drag.current = null;
    const store = useSidebarPrefsStore.getState();
    if (store.resizing) store.setWidth(store.width);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const wider = side === 'left' ? 'ArrowRight' : 'ArrowLeft';
    const narrower = side === 'left' ? 'ArrowLeft' : 'ArrowRight';
    const next = event.key === wider ? width + KEY_STEP
      : event.key === narrower ? width - KEY_STEP
      : event.key === 'Home' ? SIDEBAR_MIN_WIDTH
      : event.key === 'End' ? SIDEBAR_MAX_WIDTH
      : null;
    if (next === null || event.ctrlKey || event.metaKey || event.altKey) return;
    event.preventDefault();
    event.stopPropagation(); // the arrow keys also move between tasks
    useSidebarPrefsStore.getState().setWidth(next);
  };

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label="Sidebar width"
      aria-valuenow={width}
      aria-valuemin={SIDEBAR_MIN_WIDTH}
      aria-valuemax={SIDEBAR_MAX_WIDTH}
      tabIndex={0}
      title="Drag to resize, double-click for the usual width"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={cancel}
      onLostPointerCapture={cancel}
      onDoubleClick={() => useSidebarPrefsStore.getState().setWidth(SIDEBAR_DEFAULT_WIDTH)}
      onKeyDown={onKeyDown}
      className={cn(
        'group/edge absolute inset-y-0 z-10 flex w-2 cursor-col-resize touch-none select-none justify-center focus:outline-none [@media(pointer:coarse)]:w-4',
        side === 'left' ? '-right-1 [@media(pointer:coarse)]:-right-2' : '-left-1 [@media(pointer:coarse)]:-left-2'
      )}
    >
      <span
        aria-hidden="true"
        className={cn('h-full w-0.5 transition-colors group-hover/edge:bg-accent group-focus-visible/edge:bg-accent', resizing && 'bg-accent')}
      />
    </div>
  );
}
