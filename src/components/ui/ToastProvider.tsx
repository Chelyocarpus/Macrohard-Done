import { useToastStore } from '../../stores/toastStore.ts';
import { useTaskStore } from '../../stores/taskStore.ts';
import { useUiStore } from '../../stores/uiStore.ts';
import { useSidebarPrefsStore } from '../../stores/sidebarPrefsStore.ts';
import { useLayoutMode } from '../../hooks/useMediaQuery.ts';
import { contentInsets, toastBottom } from '../../utils/layout.ts';
import { ToastContainer } from './Toast.tsx';

/**
 * Messages sit at the bottom left of the page content: to the right of the sidebar on larger screens
 * (or of the open details, which are on the left when the sidebar is on the right) and at the left edge on phones, always above the "Add a task" bar
 * so neither covers the other. While the task details are a bottom sheet on a phone, they sit just above the
 * sheet's buttons (Duplicate, Pin, Complete, Move, Done) instead of covering them. The chips and help that the add bar
 * shows while typing, and its second line with large text on a phone, push them up in the same way.
 */
export function ToastProvider() {
  const { toasts, removeToast } = useToastStore();
  const sidebarCollapsed = useTaskStore((state) => state.sidebarCollapsed);
  const layout = useLayoutMode();
  const side = useSidebarPrefsStore((state) => state.side);
  const detailPaneOpen = useUiStore((state) => state.detailPaneCount > 0);
  const sheetFooterHeight = useUiStore((state) => state.bottomSheetFooterHeight);
  const trayHeight = useUiStore((state) => state.addBarTrayHeight);

  // Left edge of the page content, plus a little space
  const left = `calc(${contentInsets(layout, sidebarCollapsed, detailPaneOpen, side).left} + 1rem)`;

  return (
    <ToastContainer
      toasts={toasts}
      onClose={removeToast}
      className="max-w-[calc(100vw-2rem)] w-96"
      style={{ left, bottom: toastBottom(sheetFooterHeight, trayHeight) }}
    />
  );
}
