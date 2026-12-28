/* eslint-disable react-refresh/only-export-components -- the class names belong to the small parts they are used with */
import type { CSSProperties, ReactNode } from 'react';
import { CSS, type Transform } from '@dnd-kit/utilities';
import { Tooltip } from './ui/Tooltip.tsx';

/** One full-width row in the sidebar (a view, a tag, Settings): 32px tall, 44px on touch screens, softly rounded */
export const ROW_CLASSES = 'w-full flex items-center gap-2 px-3 min-h-8 [@media(pointer:coarse)]:min-h-11 rounded-md text-left text-sm transition-colors';

/** A tag or a whole group while it is being put in order: lifted off the sidebar, above its neighbours */
export const DRAGGED_ROW_CLASS = 'relative z-10 rounded-md bg-canvas shadow-lg ring-1 ring-accent';

/** Where a row is drawn while rows are being put in order. Only up and down: they are in one column. */
export const draggedRowStyle = (transform: Transform | null, transition: string | undefined): CSSProperties | undefined =>
  transform ? { transform: CSS.Translate.toString({ ...transform, x: 0 }), transition } : undefined;

/** "TAGS" with the actions for that section at the right */
export function SectionHeading({ title, actions }: { title: string; actions?: ReactNode }) {
  return (
    <div className="flex items-center justify-between pl-3 pr-1 pt-4 pb-1">
      <h3 className="text-xs font-semibold uppercase tracking-wide text-muted">{title}</h3>
      <div className="flex items-center">{actions}</div>
    </div>
  );
}

export function HeadingAction({ label, onClick, children }: { label: string; onClick: () => void; children: ReactNode }) {
  return (
    <Tooltip label={label} side="bottom">
      <button
        type="button"
        onClick={onClick}
        aria-label={label}
        className="hit-area flex h-8 w-8 items-center justify-center rounded-md text-muted transition-colors hover:bg-hover hover:text-ink [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11"
      >
        {children}
      </button>
    </Tooltip>
  );
}
