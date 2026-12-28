import { useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { cn } from '../../utils/cn.ts';
import { useSidebarPrefsStore } from '../../stores/sidebarPrefsStore.ts';
import { useLayoutMode } from '../../hooks/useMediaQuery.ts';
import { useFocusTrap } from '../../hooks/useFocusTrap.ts';
import { Button } from './Button.tsx';

interface SidePanelProps {
  /** Heading, and the name screen readers announce */
  title: string;
  onClose: () => void;
  children: ReactNode;
  /** Buttons along the bottom */
  footer: ReactNode;
}

/**
 * The panel across from the sidebar (so usually on the right) to make or change something (a list, a group): a dimmed backdrop you can click
 * to close, a heading with a close button, a scrolling body and a footer for the buttons. Render it only while it is open.
 * It is drawn at the end of the page, not where it is used: inside the sidebar, which lies under the open task details, it
 * would lie under them too.
 * Escape is handled by the form inside, because it may have something of its own to close first (the emoji picker).
 */
export function SidePanel({ title, onClose, children, footer }: SidePanelProps) {
  const ref = useRef<HTMLDivElement>(null);
  useFocusTrap(ref, true);
  const sidebarOnRight = useSidebarPrefsStore((state) => state.side === 'right');
  const onLeft = useLayoutMode() !== 'narrow' && sidebarOnRight; // a small window has no sidebar beside the page

  return createPortal(
    <div ref={ref} className={cn('fixed inset-0 z-40 flex', onLeft && 'flex-row-reverse')} role="dialog" aria-modal="true" aria-label={title}>
      {/* Not the second click of a double-click: it was meant for the button that opened this, and lands here */}
      <div className="flex-1 bg-black/25" onClick={(event) => { if (event.detail < 2) onClose(); }} />
      <div className="relative flex w-full flex-col bg-canvas shadow-xl pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] sm:w-96">
        <div className="flex items-center justify-between border-b border-line px-6 py-3">
          <h2 className="text-xl font-semibold text-ink">{title}</h2>
          <Button variant="ghost" size="sm" onClick={onClose} aria-label="Close" className="h-10 w-10 rounded-full p-0">
            <X size={20} aria-hidden="true" />
          </Button>
        </div>
        <div className="flex-1 space-y-7 overflow-y-auto px-6 py-6">{children}</div>
        <div className="flex items-center justify-between gap-3 border-t border-line px-6 py-4">{footer}</div>
      </div>
    </div>,
    document.body
  );
}
