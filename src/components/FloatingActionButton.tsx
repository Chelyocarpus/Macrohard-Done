import { useState, useRef, useEffect } from 'react';
import { Plus, X } from 'lucide-react';
import { cn } from '../utils/cn.ts';
import { QUICK_ADD_EVENT } from '../hooks/useKeyboardShortcuts.ts';
import { useModalOpen } from '../hooks/useModalOpen.ts';
import { useQuickAddHelp } from '../hooks/useQuickAddHelp.ts';
import { useUiStore } from '../stores/uiStore.ts';
import { QuickAddHelpButton, QuickAddPreview } from './QuickAddPreview.tsx';

interface FloatingActionButtonProps {
  onQuickAdd: () => void;
  /** Returns true when the task was created; the typed text is kept when it returns false. */
  onInlineTaskCreate?: (title: string) => boolean;
  className?: string;
  // Immediate state-based positioning (not waiting for DOM)
  isAnySidebarOpening?: boolean;
}

export function FloatingActionButton({
  onQuickAdd,
  onInlineTaskCreate,
  className,
  isAnySidebarOpening = false
}: FloatingActionButtonProps) {
  const [quickAddText, setQuickAddText] = useState('');
  const [isQuickAddMode, setIsQuickAddMode] = useState(false);
  // A dialog or side panel is open over the page (see hooks/useModalOpen.ts)
  const modalOpen = useModalOpen();
  const inputRef = useRef<HTMLInputElement>(null);
  const fabContainerRef = useRef<HTMLDivElement>(null);
  const trayRef = useRef<HTMLDivElement>(null);
  const barRef = useRef<HTMLDivElement>(null);

  // While a side panel (task details, list or group editor) is open the bar is hidden: the panel has its
  // own buttons, and the bar would only sit on top of the dimmed page. Hidden with CSS rather than
  // unmounted, so a half-typed task is still there when the panel closes.
  const hideBar = isAnySidebarOpening || modalOpen;

  const help = useQuickAddHelp(isQuickAddMode, { hidden: hideBar });

  // Tells the messages how much room the chips and the help take, so a message about the last task does not cover
  // the chips of the next one. The bar's second line (large text on a phone) counts as well, as the messages expect one
  // line. A hidden bar (a panel is open) measures 0.
  useEffect(() => {
    const tray = trayRef.current;
    const bar = barRef.current;
    if (!isQuickAddMode || !tray || !bar) return;
    const report = () => {
      const secondLine = Math.max(0, bar.offsetHeight - parseFloat(getComputedStyle(bar).minHeight)) || 0;
      useUiStore.getState().setAddBarTrayHeight(tray.offsetHeight + secondLine);
    };
    report();
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(report) : null;
    observer?.observe(tray);
    observer?.observe(bar);
    return () => {
      observer?.disconnect();
      useUiStore.getState().setAddBarTrayHeight(0);
    };
  }, [isQuickAddMode]);

  // The "N" shortcut: open the bar and put the cursor in it (or just focus it when already open)
  useEffect(() => {
    const open = () => {
      setIsQuickAddMode(true);
      inputRef.current?.focus();
    };
    window.addEventListener(QUICK_ADD_EVENT, open);
    return () => window.removeEventListener(QUICK_ADD_EVENT, open);
  }, []);

  // Close menu when clicking outside
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      // Use component ref instead of global query selector for robustness
      if (fabContainerRef.current && !fabContainerRef.current.contains(event.target as Node)) {
        setIsQuickAddMode(false);
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // Ref callback to focus input when it's mounted
  const inputRefCallback = (element: HTMLInputElement | null) => {
    inputRef.current = element;
    // Focus the input immediately when it's mounted in quick add mode
    if (element && isQuickAddMode) {
      element.focus();
    }
  };

  // Handle keyboard navigation
  const handleKeyDown = (e: React.KeyboardEvent) => {
    // With the help open, Escape closes only the help (useQuickAddHelp)
    if (e.key === 'Escape' && !help.open) {
      setIsQuickAddMode(false);
      setQuickAddText('');
    }
  };

  const handleQuickAdd = () => {
    if (quickAddText.trim()) {
      // Create task directly inline if handler is provided
      if (onInlineTaskCreate) {
        // Keep the typed text if creation failed so it isn't lost
        // The bar stays open and focused so several tasks can be typed in a row (Esc closes it)
        if (onInlineTaskCreate(quickAddText.trim())) {
          setQuickAddText('');
          inputRef.current?.focus();
        }
      } else {
        // Fallback to opening modal
        onQuickAdd();
        setQuickAddText('');
        setIsQuickAddMode(false);
      }
    }
  };

  const handleQuickAddKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      handleQuickAdd();
    }
  };

  return (
    <div
      ref={fabContainerRef}
      className={cn(
        // The strip itself lets taps through (on a phone it is as wide as the screen but only the button is solid)
        "absolute bottom-[max(1rem,env(safe-area-inset-bottom))] left-4 right-4 z-50 pointer-events-none",
        hideBar ? "hidden" : "flex flex-col gap-2", // Spans the full available width when shown (toastBottom in utils/layout.ts counts on this gap)
        className
      )}
      onKeyDown={handleKeyDown}
    >
      {/* Phones, closed: just a round button in the bottom right corner. Tapping it opens the field below. */}
      {!isQuickAddMode && (
        <button
          type="button"
          onClick={() => setIsQuickAddMode(true)}
          aria-label="Add a task"
          className="sm:hidden pointer-events-auto ml-auto h-14 w-14 rounded-full flex items-center justify-center flex-shrink-0 bg-list text-on-list shadow-lg active:scale-95 transition-transform focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-list focus-visible:ring-offset-2 focus-visible:ring-offset-canvas"
        >
          <Plus size={26} strokeWidth={2.5} aria-hidden="true" />
        </button>
      )}

      {/* While typing: the help (after a press on "?") and what each shortcut will do. No height while there is neither. */}
      {isQuickAddMode && (
        // A click in it puts the cursor back in the field, like a click on the bar
        <div ref={trayRef} onClick={() => inputRef.current?.focus()}>
          <QuickAddPreview
            text={quickAddText}
            helpOpen={help.open}
            helpId={help.id}
            className="pointer-events-auto max-h-[min(24rem,45dvh)] rounded-xl border border-line bg-canvas p-3 shadow-lg"
          />
        </div>
      )}

      {/* A plain surface bar: it reads as an input field, with the one accent colour only on the plus, the
          focus ring and the Add button. A list's own colour never reaches these controls. On a phone it is
          only there while open (the round button above is the closed state). Open, it is one line high as long as the
          field keeps 6rem; with less (large text on a phone) "?" and "Add" go to a second line. */}
      <div
        ref={barRef}
        className={cn(
          "pointer-events-auto w-full items-center gap-x-3 pl-2.5 sm:pl-3 pr-2.5 sm:pr-3 rounded-xl border transition-shadow duration-150",
          "bg-canvas",
          isQuickAddMode ? "flex flex-wrap gap-y-1 py-1.5 min-h-12 sm:min-h-14" : "hidden sm:flex h-12 sm:h-14",
          isQuickAddMode
            ? "border-list ring-1 ring-list shadow-lg"
            : "border-line shadow-md hover:shadow-lg"
        )}
        onClick={() => inputRef.current?.focus()}
      >
        <span
          aria-hidden="true"
          className="hidden sm:flex w-9 h-9 rounded-full items-center justify-center flex-shrink-0 bg-list text-on-list"
        >
          <Plus size={20} strokeWidth={2.5} />
        </span>
        {/* There is no Esc key on a phone, so the open field gets a way to close it (what was typed is kept) */}
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setIsQuickAddMode(false);
          }}
          aria-label="Close"
          className="sm:hidden w-8 h-8 rounded-full flex items-center justify-center flex-shrink-0 text-muted hover:bg-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-list"
        >
          <X size={20} aria-hidden="true" />
        </button>

        {isQuickAddMode ? (
          <>
            <input
              ref={inputRefCallback}
              value={quickAddText}
              onChange={(e) => setQuickAddText(e.target.value)}
              onKeyDown={handleQuickAddKeyDown}
              placeholder='e.g. "Call Mom tomorrow #home !"'
              aria-description="Add #tag, @list, ! for important, a time such as 15:00, ~30m for a reminder, or a day such as friday at the end"
              aria-label="New task name"
              className="flex-1 min-w-24 bg-transparent text-base text-ink placeholder:text-muted border-none outline-none"
            />
            <div className="ml-auto flex items-center gap-3">
              <QuickAddHelpButton open={help.open} controls={help.id} onToggle={help.toggle} />
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  handleQuickAdd();
                }}
                disabled={!quickAddText.trim()}
                className="px-4 h-8 sm:h-9 rounded-md text-sm font-semibold flex-shrink-0 transition-colors bg-list text-on-list hover:opacity-90 disabled:opacity-40 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-list focus-visible:ring-offset-2 focus-visible:ring-offset-canvas"
              >
                Add
              </button>
            </div>
          </>
        ) : (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setIsQuickAddMode(true);
            }}
            className="flex-1 min-w-0 h-full flex items-center justify-between gap-3 text-left rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-list"
          >
            <span className="truncate text-base text-muted">Add a task</span>
            <kbd className="hidden sm:inline [@media(hover:none)]:hidden flex-shrink-0 px-2 py-0.5 rounded-md border border-line bg-sidebar text-xs font-sans text-muted">
              N
            </kbd>
          </button>
        )}
      </div>
    </div>
  );
}
