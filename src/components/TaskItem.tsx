import { useState, memo, Fragment, type ReactNode } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { Star, Sun, Pin, Ellipsis, Check, Trash2 } from 'lucide-react';
import { useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import type { Task } from '../types/index.ts';
import { useTaskStore } from '../stores/taskStore.ts';
import { useUiStore } from '../stores/uiStore.ts';
import { useCompletionHoldStore } from '../stores/completionHoldStore.ts';
import { toggleTaskWithHold } from '../utils/completeTask.ts';
import { findTaskRow, focusTaskRowSoon } from '../utils/taskDom.ts';
import { checkRangeTo } from '../utils/bulkTasks.ts';
import { groupIconOverride } from '../utils/emojiUtils.ts';
import { highlightSegments, sameTerms } from '../utils/search.ts';
import { MATCH_HIGHLIGHT_CLASS } from '../utils/matchHighlight.ts';
import { useSwipeRow } from '../hooks/useSwipeRow.ts';
import { Button } from './ui/Button.tsx';
import { Tooltip } from './ui/Tooltip.tsx';
import { cn } from '../utils/cn.ts';
import { formatDate } from '../utils/dateUtils.ts';
import { dueTimeLabel } from '../utils/taskMeta.ts';
import { DUE_TODAY_NOTE, isDueToday, isInMyDay, myDayLabel } from '../utils/myDay.ts';
import { useDateTimePrefs } from '../stores/dateFormatStore.ts';
import { useToday } from '../stores/todayStore.ts';
import { TaskDetailSidebar } from './TaskDetailSidebar.tsx';
import { TaskDescription, TaskDue, TaskListLink, TaskMeta } from './TaskMeta.tsx';
import { useContextMenuHandler, useContextMenuButtonHandler } from './ui/useContextMenu.ts';
import { createTaskContextMenu } from './ui/contextMenus.tsx';

interface TaskItemProps {
  task: Task;
  isDragEnabled?: boolean;
  isDragging?: boolean;
  isOverlay?: boolean;
  activeTaskId?: string | null;
  /** The one row in the list that Tab can reach (the selected one, or the first). The others are reached with the arrow keys. */
  tabbable?: boolean;
  /** Search view: words to highlight in the title */
  highlight?: readonly string[];
  /** Search view: a line shown under the title (e.g. where the words were found in the notes) */
  extra?: ReactNode;
  /** Search view: always show the list's name, also for the default Tasks list */
  showListName?: boolean;
}

function TaskItemComponent({ task, isDragEnabled = false, isDragging: providedIsDragging = false, isOverlay = false, activeTaskId = null, tabbable = false, highlight, extra, showListName = false }: TaskItemProps) {
  useDateTimePrefs(); // dates here follow the chosen style, so draw again when it changes
  useToday(); // draws from today's date, so draw again on a new day
  // Select only what this item needs (actions are stable; lists/groups change rarely) so
  // unrelated store updates, such as editing another task, don't re-render every item.
  const {
    toggleImportant, toggleSubTask, deleteTask, addTask, toggleMyDay, togglePin, toggleGlobalPin,
    lists, listGroups, currentView, categories, rowDensity,
  } = useTaskStore(useShallow((state) => ({
    toggleImportant: state.toggleImportant,
    toggleSubTask: state.toggleSubTask,
    deleteTask: state.deleteTask,
    addTask: state.addTask,
    toggleMyDay: state.toggleMyDay,
    togglePin: state.togglePin,
    toggleGlobalPin: state.toggleGlobalPin,
    lists: state.lists,
    listGroups: state.listGroups,
    currentView: state.currentView,
    categories: state.categories,
    rowDensity: state.rowDensity,
  })));

  // Destructure task properties for cleaner code
  const { 
    id: taskId, 
    title, 
    listId, 
    completed, 
    important, 
    myDay, 
    dueDate,
    dueTime,
    reminder,
    remindBefore,
    notes,
    repeat, 
    repeatDays, 
    steps, 
    pinned, 
    pinnedGlobally
  } = task;
  

  
  // Only use sortable hook if drag is enabled
  const sortable = useSortable({ 
    id: taskId,
    disabled: !isDragEnabled
  });
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging: sortableIsDragging,
  } = sortable;
  
  // Only what the row still needs from the drag library's attributes: the hidden drag instructions. (`role` is the
  // row's own, see below, and the pressed state / "sortable" description would be wrong on a list item.)
  const dragAttributes = { tabIndex: attributes.tabIndex, 'aria-disabled': attributes['aria-disabled'], 'aria-describedby': attributes['aria-describedby'] };

  // Use provided isDragging or sortable.isDragging
  const isDragging = providedIsDragging || sortableIsDragging;
  // Selection and the open details panel live in a small shared store so the keyboard shortcuts can
  // drive them. These selectors return plain values, so only the affected rows re-render.
  const selected = useUiStore((state) => state.selectedTaskId === taskId);
  const showEditSidebar = useUiStore((state) => state.openTask?.id === taskId);
  // Ticked for a bulk action (Ctrl/Shift+click, X, Ctrl+A); the selection bar acts on these
  const checked = useUiStore((state) => state.checkedTaskIds.includes(taskId));
  // The request object itself (new for every shortcut press), so the open details can react to a repeated D or R
  const detailRequest = useUiStore((state) => (state.openTask?.id === taskId ? state.openTask : null));
  const [showSteps, setShowSteps] = useState(false);
  // Only counts while the task is still completed: an Undo during the hold must not collapse an open task
  const collapsing = useCompletionHoldStore((state) => state.phases[taskId] === 'collapsing') && completed;
  // Which part of the page the row is in: a task that was just completed waits among the open ones for a moment
  const held = useCompletionHoldStore((state) => !!state.phases[taskId]);

  // Touch: swipe right = My Day, swipe left = delete (with Undo). The "more" menu has both for every other input.
  const swipe = useSwipeRow({
    enabled: !isOverlay,
    onAction: (action) => {
      if (action === 'my-day') toggleMyDay(taskId);
      else deleteTask(taskId);
    },
  });

  // Get the list this task belongs to
  const taskList = lists.find(list => list.id === listId);

  // Check if group has icon override enabled
  const group = taskList?.groupId ? listGroups.find(g => g.id === taskList.groupId) ?? null : null;
  const displayEmoji = groupIconOverride(group) ?? taskList?.emoji;

  // Completing keeps the row in place for a moment before it moves to "Completed" (see completeTask.ts)
  const handleToggleComplete = () => {
    toggleTaskWithHold(taskId);
  };

  const handleToggleImportant = () => {
    toggleImportant(taskId);
  };

  const handleEdit = () => {
    useUiStore.getState().openTaskDetails(taskId);
  };

  // From the right-click menu: open the details with the date picker already showing
  const handleSetDueDate = () => {
    useUiStore.getState().openTaskDetails(taskId, 'due');
  };

  const handleDelete = () => {
    deleteTask(taskId);
  };

  const handleDuplicate = () => {
    addTask(title, listId, {
      important,
      dueDate,
      dueTime,
      reminder,
      remindBefore,
      notes,
      myDay,
      repeat,
      repeatDays,
      steps: steps.map(step => ({ title: step.title })),
      categoryIds: task.categoryIds,
    });
  };

  const handleToggleMyDay = () => {
    toggleMyDay(taskId);
  };

  const handleTogglePin = () => {
    togglePin(taskId);
  };

  const handleToggleGlobalPin = () => {
    toggleGlobalPin(taskId);
  };

  const handleToggleStep = (stepId: string) => {
    toggleSubTask(taskId, stepId);
  };

  // Clicking or tapping the row opens the task details (the steps have their own toggle button).
  // Ctrl/Cmd+click ticks the task and Shift+click ticks everything from the selected row to this one (see
  // utils/bulkTasks.ts). Once any task is ticked a plain click ticks too, so a touch screen can pick several.
  // Pitfalls guarded against: clicks on links, buttons and inputs inside the row keep their own behaviour. Whether
  // text is selected somewhere must not matter: a quick second click or a hand that moves a little used to select the
  // title, and the click was then ignored. The row's text can't be selected (`select-none`); the details have it to copy.
  // A click on text that can't be selected leaves an older selection standing, so the row clears it itself.
  const handleTaskClick = (e: React.MouseEvent) => {
    if ((e.target as HTMLElement).closest('a, button, input, textarea, label, select')) return;
    if (swipe.consumeClick()) return; // the tap a browser sends when a swipe ends
    window.getSelection()?.removeAllRanges();
    if (!isOverlay) {
      if (e.shiftKey) {
        checkRangeTo(taskId);
        focusTaskRowSoon(taskId);
        return;
      }
      if (e.ctrlKey || e.metaKey || useUiStore.getState().checkedTaskIds.length > 0) {
        const ui = useUiStore.getState();
        ui.toggleChecked(taskId);
        ui.selectTask(taskId);
        focusTaskRowSoon(taskId);
        return;
      }
    }
    // Clicking the row whose details are already open closes them again and lets go of the task (no selection,
    // no focus). The panel saves what was typed when it closes, so nothing is lost.
    if (!isOverlay && useUiStore.getState().openTask?.id === taskId) {
      releaseTask();
      return;
    }
    handleEdit();
  };

  // Closes the details and lets go of the task: no selection, no focus on its row
  // Pitfall guarded against: the modal details (narrow screens) give focus back to the row when they unmount, and the
  // row selects itself when focused. That happens after this function returns, so the row is released once more in
  // the next frame, unless the details were opened again (or another row took over) in the meantime.
  const releaseTask = () => {
    const ui = useUiStore.getState();
    ui.closeTaskDetails(taskId);
    // The keyboard selection may have moved to another row while these details stayed open: leave that one alone
    if (ui.selectedTaskId === taskId) ui.selectTask(null);
    window.requestAnimationFrame(() => {
      if (useUiStore.getState().openTask?.id === taskId) return;
      const active = document.activeElement;
      if (active instanceof HTMLElement && findTaskRow(taskId)?.contains(active)) active.blur();
      if (useUiStore.getState().selectedTaskId === taskId) useUiStore.getState().selectTask(null);
    });
  };

  // A click with Shift or Ctrl/Cmd must not also start a text selection or move focus (the click handler does both jobs)
  const handleMouseDownCapture = (e: React.MouseEvent) => {
    if ((e.shiftKey || e.ctrlKey || e.metaKey) && !(e.target as HTMLElement).closest('a, button, input, textarea, label, select')) {
      e.preventDefault();
    }
  };

  // From the more menu: start selecting several tasks with this one
  const handleSelect = () => {
    const ui = useUiStore.getState();
    if (!ui.checkedTaskIds.includes(taskId)) ui.toggleChecked(taskId);
    ui.selectTask(taskId);
  };

  // The same menu opens from a right-click and from the visible "more" button (for touch screens)
  const getTaskMenu = () => createTaskContextMenu(task, {
    onEdit: handleEdit,
    onDelete: handleDelete,
    onToggleComplete: handleToggleComplete,
    onToggleImportant: handleToggleImportant,
    onToggleMyDay: handleToggleMyDay,
    onTogglePin: handleTogglePin,
    onToggleGlobalPin: handleToggleGlobalPin,
    onDuplicate: handleDuplicate,
    onSetDueDate: handleSetDueDate,
    onManageCategories: handleEdit, // Opens edit sidebar where categories can be managed
    onSelect: handleSelect,
    selected: checked,
  });
  const handleContextMenu = useContextMenuHandler(getTaskMenu);
  const handleMenuButtonClick = useContextMenuButtonHandler(getTaskMenu);

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
  };

  // The list name only helps where tasks from several lists are mixed (My Day, Planned, ...), not inside a list
  const showListTag = !!taskList && (showListName || (currentView !== 'list' && !taskList.isSystem));
  // A completed task is one quiet line in every density: title and list. While it is held in place after being ticked it
  // keeps its full look, so the rows below it do not jump before it moves away.
  const quiet = completed && !held;
  const minimal = rowDensity === 'minimal';
  const oneLine = quiet || minimal;
  // An open minimal row names its list only where it is asked for (Search): two tasks with the same name look alike there
  const listLink = taskList && (quiet ? showListTag : minimal && showListName)
    ? <TaskListLink list={taskList} emoji={displayEmoji} className={cn('flex-shrink-0', quiet ? 'max-w-[40%]' : 'max-w-[30%]')} />
    : null;

  // The next open step in a comfortable row, ticked from the row itself
  // Pitfall guarded against: the circle goes away with the last step, and the keyboard focus with it, so the row takes it.
  const handleTickStep = (stepId: string, viaKeyboard: boolean) => {
    const last = !steps.some((step) => !step.completed && step.id !== stepId);
    handleToggleStep(stepId);
    if (last && viaKeyboard) focusTaskRowSoon(taskId);
  };

  // "due tomorrow" but "due Nov 21, 2026": only the relative words are lower-cased
  const dueText = dueDate ? formatDate(dueDate) : '';
  const dueClock = dueDate ? dueTimeLabel(dueTime) : '';
  const dueLabel = dueDate ? `, due ${['Today', 'Tomorrow', 'Yesterday'].includes(dueText) ? dueText.toLowerCase() : dueText}${dueClock ? ` ${dueClock}` : ''}` : '';
  // The name stays the same; whether it is done is said by aria-pressed (a changing name plus aria-pressed says it twice)
  const checkLabel = `Complete task: ${title}${dueLabel}`;

  // The pin: one click pins to the top of the list, or unpins when it is pinned (also from "all views", which the
  // more menu can set)
  const handlePinClick = () => (pinnedGlobally ? handleToggleGlobalPin() : handleTogglePin());
  const pinLabel = pinnedGlobally ? 'Unpin from all views' : pinned ? 'Unpin from the top of the list' : 'Pin to the top of the list';

  // Which buttons a row has depends on its density: minimal rows leave out the pin (it is in the "more" menu), and
  // completed ones keep only "more" (see there).
  // The ones a row has are always shown, so a card looks the same whether or not it is selected or hovered, and nothing
  // appears or disappears as you move through the list with the arrow keys. A button that is set (in My Day,
  // important, pinned) is drawn in its colour; one that is off is drawn quiet.
  // Touch screens have no hover, and narrow screens (under 640px) work like them even with a mouse: a sun or pin that
  // is off would take about 32px of a narrow card and cut the title short for nothing, so there they show only when
  // set (the "more" menu and swipes reach them); the star and "more" are always shown.
  // In the My Day page every task is in My Day, so a blue sun on each row says nothing and looks like a status, not a
  // button. There it is drawn like the other buttons that are off, still filled to say "in My Day".
  // A task due today is in My Day by itself: its sun is on too, but it says why and cannot switch it off.
  const dueToday = isDueToday(task);
  const inMyDay = isInMyDay(task);
  const sunLabel = myDayLabel(task);
  const sunIsStatus = inMyDay && currentView !== 'my-day';
  const NO_TOUCH_WHEN_OFF = 'max-sm:hidden [@media(hover:none)]:hidden';

  // Touch screens get larger targets (44px) and no hover-only controls
  // A little space between neighbours (the star, sun, pin and "more" are easy to mix up when they touch)
  const ACTION_BUTTON = 'p-0 h-9 w-9 [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11 rounded-full flex-shrink-0';

  const row = (
      <div
        ref={setNodeRef}
        style={style}
        {...(isDragEnabled ? { ...dragAttributes, ...listeners } : {})}
        // A row is a list item, so a screen reader can say "task 2 of 5" and jump between them. (The drag library's own
        // role, "button", and its "sortable" description are left out: they would replace "list item", and there are real
        // buttons inside the row.) The copy shown while dragging is not part of the list.
        role={isOverlay ? undefined : 'listitem'}
        // Keyboard: one row is in the Tab order (roving tabindex); the arrow keys move between rows (see
        // hooks/useKeyboardShortcuts.ts). The copy shown while dragging is not a real row.
        {...(isOverlay ? {} : { 'data-task-id': taskId, 'data-task-section': completed && !held ? 'done' : 'open', 'data-task-checked': checked ? 'true' : undefined })}
        tabIndex={!isOverlay && (selected || tabbable) ? 0 : -1}
        aria-current={selected ? 'true' : undefined}
        onFocus={() => useUiStore.getState().selectTask(taskId)}
        className={cn(
          // A card: its own rounded, bordered surface with a soft shadow, so each task stands out from the page
          // (the list puts a gap between cards). Colour is kept for the few things that carry meaning: overdue
          // (red), today (accent) and important (star).
          // The card keeps an opaque background; hover and selected tints are laid over it as a gradient, so the page's
          // faint list colour never shows through and the copy shown while dragging needs no extra background.
          'task-item group relative cursor-pointer select-none transition-[background-color,border-color,box-shadow] px-4 py-2 rounded-xl border border-line bg-canvas shadow-sm [@media(pointer:coarse)]:touch-pan-y',
          'hover:bg-[image:linear-gradient(var(--row-hover),var(--row-hover))] hover:shadow-md',
          // Selected: a border in the list's colour plus a stronger tint than hover, so the two never look alike.
          // Only for a mouse or keyboard: they use the selection (arrow keys, shortcuts). On a touch screen a tap
          // would leave the card looking "selected" with nothing to do next, so there it shows only while the card's
          // details are open (the permanent pane on a wide screen).
          // Focus ring: 2px accent, inside the card so the list can't clip it.
          selected && !isOverlay && '[@media(pointer:fine)]:border-list [@media(pointer:fine)]:bg-[image:linear-gradient(var(--row-selected),var(--row-selected))]',
          showEditSidebar && !isOverlay && 'border-list bg-[image:linear-gradient(var(--row-selected),var(--row-selected))]',
          // Ticked for a bulk action: an accent border, a tint and a bar on the left edge (not colour alone)
          checked && !isOverlay && 'border-accent bg-[image:linear-gradient(rgb(var(--c-accent)/0.12),rgb(var(--c-accent)/0.12))] shadow-[inset_4px_0_0_0_rgb(var(--c-accent))]',
          'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent',
          // While swiping the content slides sideways; keep it inside the card so the list doesn't scroll sideways
          swipe.offset !== 0 && 'overflow-hidden',
          isOverlay && 'shadow-lg',
          isDragging && !isOverlay && 'opacity-0',
          activeTaskId && activeTaskId !== taskId && !isDragging && 'opacity-40'
        )}
        onClick={handleTaskClick}
        onMouseDownCapture={handleMouseDownCapture}
        onContextMenu={handleContextMenu}
        {...swipe.handlers}
      >
        {/* Behind the row while it is being swiped: what letting go will do */}
        {swipe.offset !== 0 && (
          <div
            aria-hidden="true"
            className={cn(
              'absolute inset-0 flex items-center px-5 text-sm font-medium text-on-accent',
              swipe.offset > 0 ? 'justify-start bg-accent' : 'justify-end bg-overdue'
            )}
          >
            {swipe.offset > 0
              ? <span className="flex items-center gap-2"><Sun size={18} />{dueToday ? DUE_TODAY_NOTE[0] : sunLabel}</span>
              : <span className="flex items-center gap-2">Delete<Trash2 size={18} /></span>}
          </div>
        )}
        <div
          className={cn(swipe.offset !== 0 && 'relative bg-canvas rounded-xl')}
          style={{
            transform: swipe.offset !== 0 ? `translateX(${swipe.offset}px)` : undefined,
            transition: swipe.dragging ? 'none' : 'transform 160ms ease-out',
          }}
        >
          {checked && <span className="sr-only">Selected. </span>}
          <div className="flex items-start gap-3">
          {/* Checkbox: a 24px circle (follows the text size); hover previews the check, checked fills with the "done" colour */}
          <Tooltip label={completed ? 'Mark as not done' : 'Mark as done'}>
          <button
            type="button"
            aria-label={checkLabel}
            aria-pressed={completed}
            onClick={(e) => {
              e.stopPropagation();
              handleToggleComplete();
            }}
            className={cn(
              // .hit-area grows the tap area to 44px on a touch screen (32px with a mouse) without changing the look
              'hit-area group/check',
              'mt-px h-6 w-6 rounded-full border-2 flex items-center justify-center transition-colors duration-[120ms] flex-shrink-0',
              completed
                ? 'bg-done border-done'
                : 'border-muted hover:border-done'
            )}
          >
            <Check
              strokeWidth={3}
              aria-hidden="true"
              className={cn(
                'h-4 w-4',
                completed ? 'text-white animate-check-in' : 'text-done opacity-0 group-hover/check:opacity-70 transition-opacity'
              )}
            />
          </button>
          </Tooltip>

          {/* Title, and beside it what a one-line row shows: the due date or reminder (minimal; in Search also the list) or
              the list (completed). In a minimal row that is too narrow for that, such as on a phone, they go under the title
              (.task-line in index.css). */}
          {/* The space on top puts the first line at the middle of the circle */}
          <div className={cn('pt-[0.2rem]', oneLine ? 'task-line' : 'min-w-0 flex-1')}>
          <div className={cn(oneLine && 'task-line-parts', quiet ? 'task-line-done' : minimal && (listLink || !dueDate) && 'task-line-long')}>
          <div className="task-content min-w-0 flex-1">
            <div
              className={cn(
                // One-line rows cut the title with an ellipsis; all of it is in the tooltip and the details panel
                'text-sm leading-[1.4] font-normal',
                oneLine ? 'line-clamp-1' : 'line-clamp-2',
                completed ? 'line-through text-muted' : 'text-ink'
              )}
              style={{
                overflowWrap: 'anywhere',
                wordBreak: 'break-word',
                whiteSpace: 'pre-wrap',
              }}
              title={title} // Show full title on hover when truncated
            >
              {highlight && highlight.length > 0
                ? highlightSegments(title, highlight).map((segment, index) => (
                    segment.match
                      ? <mark key={index} className={MATCH_HIGHLIGHT_CLASS}>{segment.text}</mark>
                      : <Fragment key={index}>{segment.text}</Fragment>
                  ))
                : title}
            </div>
          </div>
          {!quiet && minimal && <TaskDue task={task} />}
          {listLink}
          </div>
          </div>

          {/* Actions on the right: sun (My Day), pin, star, and "more"; see above for which rows have which. Set ones are in colour. */}
          {/* The negative top and bottom margins cancel the buttons' extra height, so the note and details start right
              under the title instead of under the taller buttons. */}
          <div className="flex items-center gap-0.5 self-start -my-1.5 -mr-1 [@media(pointer:coarse)]:-my-[11px] [@media(pointer:coarse)]:gap-1">
            {!quiet && (
            <Tooltip label={sunLabel}>
            <Button
              variant="ghost"
              size="sm"
              aria-label={sunLabel}
              aria-pressed={dueToday ? undefined : myDay}
              aria-disabled={dueToday || undefined}
              onClick={(e) => {
                e.stopPropagation();
                handleToggleMyDay();
              }}
              className={cn(
                ACTION_BUTTON,
                sunIsStatus ? 'text-accent' : 'text-muted hover:text-ink',
                // Only a sun the person set themselves is worth the room on a narrow card
                !(myDay && sunIsStatus) && NO_TOUCH_WHEN_OFF,
                dueToday && 'cursor-default'
              )}
            >
              <Sun size={16} className={inMyDay ? 'fill-current' : ''} />
            </Button>
            </Tooltip>
            )}

            {!oneLine && (
            <Tooltip label={pinLabel}>
            <Button
              variant="ghost"
              size="sm"
              aria-label={pinLabel}
              aria-pressed={pinned || pinnedGlobally}
              onClick={(e) => {
                e.stopPropagation();
                handlePinClick();
              }}
              className={cn(
                ACTION_BUTTON,
                // pinned to all views reads as the accent, pinned to its list as normal text
                pinnedGlobally ? 'text-accent' : pinned ? 'text-ink' : cn('text-muted hover:text-ink', NO_TOUCH_WHEN_OFF)
              )}
            >
              <Pin size={16} className={pinned || pinnedGlobally ? 'fill-current' : ''} />
            </Button>
            </Tooltip>
            )}

            {!quiet && (
            <Tooltip label={important ? 'Remove importance' : 'Mark as important'}>
            <Button
              variant="ghost"
              size="sm"
              aria-label={important ? 'Remove importance' : 'Mark as important'}
              aria-pressed={important}
              onClick={(e) => {
                e.stopPropagation();
                handleToggleImportant();
              }}
              className={cn(ACTION_BUTTON, important ? 'text-star-edge' : 'text-muted hover:text-star-edge')}
            >
              <Star size={16} className={important ? 'fill-star' : ''} />
            </Button>
            </Tooltip>
            )}

            {/* More - same menu as right-click, so touch screens can reach every task action.
                On a completed task the sun, pin and star are gone, and without a touch screen this one is out of sight too, as a
                right-click opens the same menu. It stays there for screen readers, and shows when Tab reaches it. */}
            <Tooltip label="More actions">
            <Button
              variant="ghost"
              size="sm"
              aria-label="More actions"
              aria-haspopup="menu"
              onClick={handleMenuButtonClick}
              className={cn(
                ACTION_BUTTON,
                'text-muted hover:text-ink',
                quiet && '[@media_not_all_and_(any-pointer:coarse)]:[&:not(:focus-visible)]:sr-only'
              )}
            >
              <Ellipsis size={16} />
            </Button>
            </Tooltip>
          </div>
          </div>

          {/* Everything under the title, on the full width of the card (not squeezed beside the action buttons, which
              matters on a phone): the note as a description, the date pills, the steps, and the tags and list. The left
              margin lines it up with the title: the 24px check plus the 12px gap (both in rem, so it follows the text size). */}
          <div className="ml-9 min-w-0">
            {!oneLine && rowDensity === 'comfortable' && <TaskDescription task={task} />}

            {extra}

            {!quiet && rowDensity !== 'minimal' && (
              <TaskMeta
                task={task}
                density={rowDensity}
                list={taskList}
                listEmoji={displayEmoji}
                showList={showListTag}
                categories={categories}
                stepsOpen={showSteps}
                onToggleSteps={() => setShowSteps((open) => !open)}
                onTickStep={handleTickStep}
              />
            )}

            {/* Steps - expandable if they exist */}
            {!oneLine && steps.length > 0 && showSteps && (
              <div className="mt-2 w-full min-w-0 overflow-hidden space-y-1">
                {steps.map((step) => (
                  // The whole line is the label, so tapping the words ticks the step too (a 14px box was hard to hit)
                  <label
                    key={step.id}
                    className="flex cursor-pointer items-start gap-2.5 py-1.5 w-full min-h-fit [@media(pointer:coarse)]:py-2.5"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <input
                      type="checkbox"
                      checked={step.completed}
                      aria-label={`Step: ${step.title}`}
                      onChange={(e) => {
                        e.stopPropagation();
                        handleToggleStep(step.id);
                      }}
                      className="rounded accent-done focus:ring-accent h-5 w-5 flex-shrink-0"
                    />
                    <span className={cn(
                      'text-sm flex-1 leading-snug',
                      step.completed ? 'line-through text-muted' : 'text-ink'
                    )}
                    style={{ overflowWrap: 'anywhere', whiteSpace: 'pre-wrap' }}
                    >
                      {step.title}
                    </span>
                  </label>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
  );

  return (
    <>
      {/* The finished row shrinks away (200ms) before it moves to "Completed"; the wrapper only exists
          during that, so dragging and the list's transforms are not clipped the rest of the time. */}
      {collapsing ? (
        <div className="row-collapse">
          <div className="min-h-0 overflow-hidden">{row}</div>
        </div>
      ) : row}

      {/* Task Detail Sidebar - mounted only while open so closed items don't each carry its state and effects */}
      {showEditSidebar && (
        <TaskDetailSidebar
          task={task}
          isOpen={showEditSidebar}
          onClose={() => {
            useUiStore.getState().closeTaskDetails(taskId);
            // Back to the row that was being edited, so keyboard users keep their place
            focusTaskRowSoon(taskId);
          }}
          // Clicking outside the panel (the dimmed list) closes it and lets go of the task, like clicking the row again
          onBackdropClick={releaseTask}
          mode="edit"
          panelRequest={detailRequest}
        />
      )}
    </>
  );
}

// Memoized component with optimized comparison
export const TaskItem = memo(TaskItemComponent, (prevProps, nextProps) => {
  // Always re-render if task data changed
  if (prevProps.task !== nextProps.task) return false;
  
  // Always re-render if drag state changed for THIS specific task
  if (prevProps.isDragEnabled !== nextProps.isDragEnabled) return false;
  if (prevProps.isDragging !== nextProps.isDragging) return false;
  if (prevProps.isOverlay !== nextProps.isOverlay) return false;
  if (prevProps.tabbable !== nextProps.tabbable) return false;

  // Search view: the highlighted words, the list name and the match line change while the task itself does not.
  // `extra` is compared by identity, so a row that gets a new match line redraws (the Search view makes one per render).
  if (!sameTerms(prevProps.highlight, nextProps.highlight)) return false;
  if (prevProps.showListName !== nextProps.showListName) return false;
  if (prevProps.extra !== nextProps.extra) return false;

  // Only re-render when activeTaskId changes in meaningful ways
  const prevActive = !!prevProps.activeTaskId;
  const nextActive = !!nextProps.activeTaskId;
  const prevIsThisTask = prevProps.activeTaskId === prevProps.task.id;
  const nextIsThisTask = nextProps.activeTaskId === nextProps.task.id;
  
  // Re-render if:
  // 1. Drag state started/stopped (null to non-null or vice versa)
  // 2. This task became the dragged task or stopped being the dragged task
  if (prevActive !== nextActive) return false;
  if (prevIsThisTask !== nextIsThisTask) return false;
  
  // No re-render needed - the visual state is the same
  return true;
});
