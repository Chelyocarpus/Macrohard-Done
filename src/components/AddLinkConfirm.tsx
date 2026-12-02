import { useRef } from 'react';
import { Button } from './ui/Button.tsx';
import { useEscapeKey } from '../hooks/useEscapeKey.ts';
import { useFocusTrap } from '../hooks/useFocusTrap.ts';
import { useTaskStore } from '../stores/taskStore.ts';
import { useUiStore } from '../stores/uiStore.ts';

/**
 * The question an add link (`#/add?title=...`) or a share from another app asks before it creates a task: it shows the
 * title and notes that came with it, and adds them to Tasks only when the person presses Add. Any web page, message or
 * QR code that knows the app's address can open an add link or build a share address, so opening one must not change
 * anything by itself.
 * Cancel, Escape, Back and a click outside close it without adding anything.
 *
 * Keyboard focus starts on Cancel (the first button), so a stray Enter or Space, for example one meant for the page the
 * person came from, cancels instead of adding.
 */
export function AddLinkConfirm() {
  const pending = useUiStore((state) => state.pendingAdd);
  const open = pending !== null;
  const boxRef = useRef<HTMLDivElement>(null);

  const cancel = () => useUiStore.getState().cancelPendingAdd();
  useEscapeKey(open, cancel, { back: true });
  useFocusTrap(boxRef, open);

  /*
   * Robustness / pitfalls guarded against:
   * - A double click, or Enter held down, on Add must not create the task twice: `takePendingAdd` hands the task over
   *   once and clears it in the same step, so a second press finds nothing to add.
   * - The task is created only here, after the person pressed Add. Opening the link or share, reloading the page or pressing
   *   Cancel create nothing: the waiting task lives in memory only, and the link was already taken out of the address.
   * - The task goes to the default "Tasks" list through the store's own `addTask`, which checks the title and writes the
   *   task in one step. A refusal is shown by the store (an error message); it is not retried, and the dialog closes
   *   either way, so one press can never add twice.
   */
  const add = () => {
    const task = useUiStore.getState().takePendingAdd();
    if (!task) return;
    useTaskStore.getState().addTask(task.title, 'all', task.notes ? { notes: task.notes } : {});
  };

  if (!pending) return null;

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40 p-4"
      onMouseDown={(event) => { if (event.target === event.currentTarget) cancel(); }}
    >
      <div
        ref={boxRef}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="add-link-title"
        aria-describedby="add-link-hint"
        className="w-full max-w-md rounded-xl border border-line bg-canvas shadow-xl"
      >
        <div className="space-y-3 px-5 py-4">
          <h2 id="add-link-title" className="text-xl font-semibold text-ink">Add this task?</h2>
          <p id="add-link-hint" className="text-sm text-muted">A link or another app asked to add this to Tasks. Add it only if you expected it.</p>
          <div className="rounded-md border border-line bg-sidebar p-3">
            <p className="break-words text-sm font-medium text-ink">{pending.title}</p>
            {pending.notes && (
              <p className="mt-2 max-h-40 overflow-y-auto whitespace-pre-wrap break-words text-xs text-muted">{pending.notes}</p>
            )}
          </div>
        </div>
        <div className="flex justify-end gap-2 border-t border-line px-5 py-3">
          <Button type="button" variant="secondary" onClick={cancel}>Cancel</Button>
          <Button type="button" onClick={add}>Add task</Button>
        </div>
      </div>
    </div>
  );
}
