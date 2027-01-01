import { startOfDay } from 'date-fns';
import { formatShortDate } from '../../utils/dateUtils.ts';
import type { Task } from '../../types/index.ts';
import { generateId } from '../../utils/storage.ts';
import { byPlace, moveBetween } from '../../utils/listOrder.ts';
import { describeAddedTask } from '../../utils/addedTask.ts';
import { alertTime, effectiveReminder, normalizeDueTime, normalizeRemindBefore, settleSnooze } from '../../utils/reminderTime.ts';
import { MAX_TASKS } from '../../utils/backup.ts';
import { untouched } from '../../utils/windowSync.ts';
import { useToastStore } from '../toastStore.ts';
import { DUE_TODAY_NOTE, isDueToday } from '../../utils/myDay.ts';
import { computeNextDueDate, normalizeInterval } from '../../utils/repeat.ts';
import { buildNextOccurrence, deduplicateCategoryIds, normalizeRepeat, toDayKey, rollOverMyDay } from './helpers.ts';
import type { NewTaskOptions, StoreContext, TaskStore } from './types.ts';

/** Task actions: adding, changing, completing, pinning and ordering tasks and their steps, and the daily My Day and repeat passes. */
export const createTaskActions = ({ set, get, saveState, flushWrites }: StoreContext): Pick<TaskStore, 'addTask' | 'updateTask' | 'deleteTask' | 'toggleTask' | 'toggleImportant' | 'toggleMyDay' | 'togglePin' | 'toggleGlobalPin' | 'addSubTask' | 'toggleSubTask' | 'deleteSubTask' | 'moveSubTask' | 'processRepeatingTasks' | 'rolloverMyDay' | 'moveTask' | 'snoozeTasks'> => ({
  /**
   * Adds a task. Returns true when it was created.
   *
   * Robustness / pitfalls guarded against (the due time and the "remind before"):
   * - A damaged due time or "remind before" (not a whole number, out of range): dropped, never stored, so the reminder
   *   time can never become an invalid date.
   * - A due time without a due date: not kept (there is no day to put it on).
   * - Both a fixed reminder and a "remind before": only the "before" one is kept, so the task has one reminder.
   * - The task is written in one `set`, all or nothing; the confirmation message can fail without undoing it.
   */
  addTask: (title: string, listId = 'all', options: NewTaskOptions = {}): boolean => {
    // Validation
    if (!title.trim()) {
      useToastStore.getState().showError('Invalid input', 'Task title cannot be empty');
      return false;
    }

    if (title.trim().length > 200) {
      useToastStore.getState().showError('Invalid input', 'Task title is too long (maximum 200 characters)');
      return false;
    }

    // Check if list exists (allow 'all' as virtual list)
    if (listId !== 'all') {
      const listExists = get().lists.some(list => list.id === listId);
      if (!listExists) {
        useToastStore.getState().showError('List not found', 'The selected list no longer exists');
        return false;
      }
    }
    
    try {
      const currentTasks = get().tasks.filter(task => task.listId === listId);
      // New tasks go to the bottom of the list, or to the top when the list is set that way
      const addToTop = get().lists.find(list => list.id === listId)?.addToTop === true;
      const orders = currentTasks.map(t => t.order);
      const nextOrder = orders.length === 0 ? 0 : addToTop ? Math.min(...orders) - 1 : Math.max(...orders) + 1;
      const remindBefore = normalizeRemindBefore(options.remindBefore);

      // Create initial steps if provided
      const initialSteps = options.steps?.map(step => ({
        id: generateId(),
        title: step.title,
        completed: false,
        createdAt: new Date(),
      })) || [];
      
      const newTask: Task = {
        id: generateId(),
        title: title.trim(),
        completed: false,
        important: options.important || false,
        myDay: options.myDay || false,
        myDayDate: options.myDay ? toDayKey() : undefined,
        pinned: false,
        pinnedGlobally: false,
        dueDate: options.dueDate,
        dueTime: options.dueDate ? normalizeDueTime(options.dueTime) : undefined,
        // A task has a fixed reminder or a "remind before", not both: the "before" one wins
        reminder: remindBefore === undefined ? options.reminder : undefined,
        remindBefore,
        notes: options.notes,
        repeat: normalizeRepeat(options.repeat),
        repeatDays: options.repeatDays,
        repeatInterval: options.repeat && options.repeat !== 'none' && options.repeatInterval ? normalizeInterval(options.repeatInterval) : undefined,
        repeatAnchor: options.repeat && options.repeat !== 'none' && options.repeatAnchor === 'completion' ? 'completion' : undefined,
        order: nextOrder,
        createdAt: new Date(),
        updatedAt: new Date(),
        listId,
        categoryIds: deduplicateCategoryIds(options.categoryIds || []),
        steps: initialSteps,
      };
      
      set((state) => ({
        tasks: [...state.tasks, newTask],
      }));
      saveState();
      
      // The message is only a courtesy: building it must never turn a saved task into a reported failure
      try {
        const state = get();
        const message = describeAddedTask({
          listName: listId === 'all' ? 'Tasks' : state.lists.find((list) => list.id === listId)?.name ?? 'Tasks',
          myDay: newTask.myDay,
          important: newTask.important,
          dueDate: newTask.dueDate ? new Date(newTask.dueDate) : undefined,
          dueTime: newTask.dueTime,
          remindBefore: newTask.remindBefore,
          reminderPassed: newTask.remindBefore !== undefined && (effectiveReminder(newTask)?.getTime() ?? Infinity) <= Date.now(),
          tagNames: state.categories.filter((category) => newTask.categoryIds.includes(category.id)).map((category) => category.name),
        });
        useToastStore.getState().showSuccess(message.title, message.description);
      } catch (toastError) {
        console.error('Error showing the task added message:', toastError);
      }
      return true;
    } catch (error) {
      console.error('Error adding task:', error);
      useToastStore.getState().showError('Error', 'Failed to create task. Please try again.');
      return false;
    }
  },

  /**
   * Changes the given fields of a task.
   *
   * Robustness / pitfalls guarded against (the due time and the "remind before"):
   * - Out-of-range or non-whole values: dropped, so a saved task never holds a time that can't be worked out.
   * - Removing the due date also removes the due time (a time with no day is meaningless). The "remind before" stays set
   *   and has no time until a due time is set again, so taking the date away by mistake loses nothing but the time.
   * - A fixed reminder and a "remind before" replace each other, so the task never has two reminders.
   * - Only the fields in `updates` change; a key that is absent leaves the stored value alone (the details panel sends
   *   just what was typed in it, so a change made in another window is not undone).
   */
  updateTask: (id: string, updates: Partial<Task>) => {
    const task = get().tasks.find(t => t.id === id);
    if (!task) {
      useToastStore.getState().showError('Task not found', 'The task you are trying to update no longer exists');
      return;
    }
    
    try {
      // Deduplicate categoryIds if they are being updated
      const processedUpdates = { ...updates };
      // A snooze is only set by snoozeTasks (from a reminder's buttons); an edit never brings one back
      delete processedUpdates.snoozedUntil;
      if (updates.categoryIds) {
        processedUpdates.categoryIds = deduplicateCategoryIds(updates.categoryIds);
      }
      if (updates.repeat !== undefined) {
        processedUpdates.repeat = normalizeRepeat(updates.repeat);
      }
      if (updates.repeatInterval !== undefined) {
        processedUpdates.repeatInterval = normalizeInterval(updates.repeatInterval);
      }
      if (updates.repeatAnchor !== undefined && updates.repeatAnchor !== 'completion') {
        processedUpdates.repeatAnchor = 'due';
      }
      // Keep the My Day day stamp in step with the flag. The details panel sends `myDay` with every
      // autosave, so an unchanged "true" must keep the original day instead of restarting it.
      if (updates.myDay !== undefined) {
        processedUpdates.myDayDate = updates.myDay
          ? (task.myDay && task.myDayDate ? task.myDayDate : toDayKey())
          : undefined;
      }
      // The due time and the "remind before" are kept as whole numbers in range; anything else is removed
      if ('dueTime' in updates) processedUpdates.dueTime = normalizeDueTime(updates.dueTime);
      if ('remindBefore' in updates) processedUpdates.remindBefore = normalizeRemindBefore(updates.remindBefore);
      // A due time only means something with a due date: taking the date away takes the time with it, and a time is not
      // kept for a task that ends up with no date
      if (!('dueDate' in updates ? updates.dueDate : task.dueDate)) processedUpdates.dueTime = undefined;
      // A task has a fixed reminder or a "remind before", not both. Setting one replaces the other; if both arrive, the
      // "before" one wins (it is what effectiveReminder reads first).
      if (processedUpdates.remindBefore !== undefined) {
        processedUpdates.reminder = undefined;
      } else if (updates.reminder) {
        processedUpdates.remindBefore = undefined;
      }

      set((state) => ({
        tasks: state.tasks.map((task) =>
          task.id === id
            ? settleSnooze(task, { ...task, ...processedUpdates, updatedAt: new Date() }) // a moved reminder drops its snooze
            : task
        ),
      }));
      saveState();
      
      // Show toast for significant updates
      if (updates.dueDate !== undefined) {
        const previousDueDate = task.dueDate;
        const newDueDate = updates.dueDate;
        
        // Check if the due date value has actually changed (compare timestamps; tolerate non-Date values)
        const toTime = (d: Date | null | undefined): number | null => (d ? new Date(d).getTime() : null);
        const dateChanged = toTime(previousDueDate) !== toTime(newDueDate);
        
        if (dateChanged) {
          if (newDueDate) {
            useToastStore.getState().showInfo('Due date updated', `"${task.title}" due date was set`);
          } else {
            useToastStore.getState().showInfo('Due date removed', `"${task.title}" due date was cleared`);
          }
        }
      }
    } catch (error) {
      console.error('Error updating task:', error);
      useToastStore.getState().showError('Error', 'Failed to update task. Please try again.');
    }
  },

  /**
   * Removes a task and offers "Undo".
   *
   * Robustness / pitfalls guarded against:
   * - Undo after the list was deleted meanwhile: the task goes back to the Tasks list instead of
   *   pointing at a list that no longer exists.
   * - Undo pressed twice, or the task already back: it is never added a second time.
   * - Unknown id: nothing happens and no toast is shown.
   */
  deleteTask: (id: string) => {
    const task = get().tasks.find(t => t.id === id);
    if (!task) return;

    set((state) => ({
      tasks: state.tasks.filter((t) => t.id !== id),
    }));
    saveState();

    useToastStore.getState().showUndo('Task deleted', `"${task.title}" was removed`, () => {
      if (get().tasks.some((t) => t.id === task.id)) return;
      const listStillExists = task.listId === 'all' || get().lists.some((l) => l.id === task.listId);
      set((state) => ({
        tasks: [...state.tasks, listStillExists ? task : { ...task, listId: 'all' }],
      }));
      saveState();
    });
  },

  /**
   * Completes or reopens a task. Completing a repeating task also creates its next occurrence.
   *
   * Robustness / pitfalls guarded against:
   * - Undo after the task was changed by hand (reopened, deleted): undo does nothing instead of
   *   flipping it back again.
   * - Completing drops a snooze; Undo puts it back (unless the reminder moved meanwhile), like the bulk Undo does.
   * - Undo of a repeating task removes the occurrence that completing it created, but only while that
   *   one is still open, so a task you already finished is not thrown away.
   * - Another window completed the task too, and its next occurrence is the one that was kept (utils/windowSync.ts):
   *   Undo removes that one, but only as it was made, so nothing that was worked on there is thrown away.
   * - The next occurrence starts with all steps open, no My Day, and a reminder moved by the same
   *   number of days as the due date.
   * - Reopening a completed repeating task forgets which occurrence it created, so completing it
   *   again creates a new one instead of pointing at an old one.
   */
  toggleTask: (id: string) => {
    const task = get().tasks.find(t => t.id === id);
    if (!task) {
      useToastStore.getState().showError('Task not found', `Could not find a task with id "${id}"`);
      return;
    }

    // Reopen
    if (task.completed) {
      set((state) => ({
        tasks: state.tasks.map((t) =>
          t.id === id ? { ...t, completed: false, repeatSpawnedId: undefined, updatedAt: new Date() } : t
        ),
      }));
      saveState();
      return;
    }

    // Complete
    const now = new Date();
    const next = buildNextOccurrence(task, now);
    const spawnedId = next?.id;

    set((state) => ({
      tasks: [
        ...state.tasks.map((t) =>
          t.id === id ? { ...t, completed: true, repeatSpawnedId: spawnedId, snoozedUntil: undefined, updatedAt: now } : t
        ),
        ...(next ? [next] : []),
      ],
    }));
    saveState();

    const description = next?.dueDate
      ? `"${task.title}" is done. Next one: ${formatShortDate(next.dueDate)}`
      : `"${task.title}" is done`;
    useToastStore.getState().showUndo('Task completed', description, () => {
      const current = get().tasks.find((t) => t.id === id);
      if (!current || !current.completed) return;
      set((state) => ({
        tasks: state.tasks
          .filter((t) => t.completed || !((spawnedId && t.id === spawnedId) || (t.id === current.repeatSpawnedId && untouched(t))))
          // A snooze it had comes back with it, as long as its reminder has not moved meanwhile (see settleSnooze)
          .map((t) => (t.id === id ? settleSnooze(task, { ...t, completed: false, repeatSpawnedId: undefined, snoozedUntil: task.snoozedUntil, updatedAt: new Date() }) : t)),
      }));
      saveState();
    });
  },

  toggleImportant: (id: string) => {
    const task = get().tasks.find(t => t.id === id);
    if (!task) {
      useToastStore.getState().showError('Task not found', `Could not find a task with id "${id}"`);
      return;
    }
    
    const newImportantState = !task.important;
    
    set((state) => ({
      tasks: state.tasks.map((task) =>
        task.id === id
          ? { ...task, important: newImportantState, updatedAt: new Date() }
          : task
      ),
    }));
    saveState();
    // No message: the star fills in (and is a pressed/unpressed toggle for screen readers), so a toast would only repeat it
  },

  /**
   * Adds a task to My Day or takes it out.
   *
   * Robustness / pitfalls guarded against:
   * - A task that is gone: nothing is written, and a message says so.
   * - A task due today is in My Day by itself, so the flag would change nothing on screen: nothing is written or
   *   saved, and a message says why it stays.
   */
  toggleMyDay: (id: string) => {
    const task = get().tasks.find(t => t.id === id);
    if (!task) {
      useToastStore.getState().showError('Task not found', `Could not find a task with id "${id}"`);
      return;
    }
    
    if (isDueToday(task)) {
      useToastStore.getState().showInfo(...DUE_TODAY_NOTE);
      return;
    }

    const newMyDayState = !task.myDay;
    
    set((state) => ({
      tasks: state.tasks.map((task) =>
        task.id === id
          ? { ...task, myDay: newMyDayState, myDayDate: newMyDayState ? toDayKey() : undefined, updatedAt: new Date() }
          : task
      ),
    }));
    saveState();
    // No message: the sun button shows its state (pressed/unpressed), so a toast would only repeat it
  },

  togglePin: (id: string) => {
    set((state) => ({
      tasks: state.tasks.map((task) =>
        task.id === id
          ? { ...task, pinned: !task.pinned, updatedAt: new Date() }
          : task
      ),
    }));
    saveState();
  },

  toggleGlobalPin: (id: string) => {
    set((state) => ({
      tasks: state.tasks.map((task) =>
        task.id === id
          ? { ...task, pinnedGlobally: !task.pinnedGlobally, updatedAt: new Date() }
          : task
      ),
    }));
    saveState();
  },

  addSubTask: (taskId: string, title: string) => {
    const newSubTask = {
      id: generateId(),
      title,
      completed: false,
      createdAt: new Date(),
    };

    set((state) => ({
      tasks: state.tasks.map((task) =>
        task.id === taskId
          ? {
              ...task,
              steps: [...task.steps, newSubTask],
              updatedAt: new Date(),
            }
          : task
      ),
    }));
    saveState();
  },

  toggleSubTask: (taskId: string, subTaskId: string) => {
    set((state) => ({
      tasks: state.tasks.map((task) =>
        task.id === taskId
          ? {
              ...task,
              steps: task.steps.map((step) =>
                step.id === subTaskId
                  ? { ...step, completed: !step.completed }
                  : step
              ),
              updatedAt: new Date(),
            }
          : task
      ),
    }));
    saveState();
  },

  deleteSubTask: (taskId: string, subTaskId: string) => {
    set((state) => ({
      tasks: state.tasks.map((task) =>
        task.id === taskId
          ? {
              ...task,
              steps: task.steps.filter((step) => step.id !== subTaskId),
              updatedAt: new Date(),
            }
          : task
      ),
    }));
    saveState();
  },

  moveSubTask: (taskId: string, subTaskId: string, direction: -1 | 1) => {
    set((state) => ({
      tasks: state.tasks.map((task) => {
        if (task.id !== taskId) return task;
        const from = task.steps.findIndex((step) => step.id === subTaskId);
        const to = from + direction;
        if (from === -1 || to < 0 || to >= task.steps.length) return task;
        const steps = [...task.steps];
        [steps[from], steps[to]] = [steps[to], steps[from]];
        return { ...task, steps, updatedAt: new Date() };
      }),
    }));
    saveState();
  },

  /**
   * Reopen completed repeating tasks saved by an older version, whose due date has passed, on their
   * next date. Tasks completed since then already created their next occurrence (see toggleTask) and
   * are skipped.
   *
   * Robustness / pitfalls guarded against:
   * - Long absence: a task that is several intervals overdue is advanced until its due date is
   *   today or later (not just one interval), so it doesn't stay overdue until the next reload.
   * - Runaway loop: catch-up is capped inside computeNextDueDate, and a repeat rule that fails
   *   to move the date forward leaves the task untouched instead of looping.
   * - No-op passes (nothing due) don't write state or storage.
   */
  processRepeatingTasks: () => {
    const today = startOfDay(new Date());
    let changed = false;

    const tasks = get().tasks.map((task) => {
      if (
        !task.completed ||
        task.repeatSpawnedId || // Completing it already created the next occurrence
        !task.repeat ||
        task.repeat === 'none' ||
        !task.dueDate ||
        startOfDay(task.dueDate) >= today
      ) {
        return task;
      }

      const nextDueDate = computeNextDueDate({ ...task, repeatAnchor: 'due' });
      if (nextDueDate.getTime() <= new Date(task.dueDate).getTime()) {
        return task; // Rule can't advance the date; leave the task as it is
      }

      changed = true;
      return {
        ...task,
        completed: false,
        dueDate: nextDueDate,
        myDay: false, // Remove from My Day when rescheduled
        myDayDate: undefined,
        snoozedUntil: undefined,
        updatedAt: new Date(),
      };
    });

    if (!changed) return;
    set({ tasks });
    saveState();
  },

  rolloverMyDay: () => {
    const tasks = rollOverMyDay(get().tasks);
    if (tasks === get().tasks) return;
    set({ tasks });
    saveState();
  },

  /**
   * Moves one task to another place in its list. Only that task counts as changed, and normally only it is written (see
   * `moveBetween`), so moving two different tasks in two windows or on two devices is no conflict.
   *
   * Robustness / pitfalls guarded against:
   * - Partial id lists (e.g. only the tasks visible under a search filter): hidden tasks are not touched and keep their
   *   places among each other.
   * - Stale ids: the list is read from the store at the moment of the move. A task that is gone is not moved, and ids that
   *   are unknown or of another list are ignored.
   * - Tasks pinned everywhere are always shown first, then those pinned in the list, then the others: the place is found
   *   among the tasks pinned like this one, so a drop past such a line lands at its near side.
   * - No room between the two neighbours: the next ones get new numbers too. Only the moved one gets a new change time,
   *   so an edit or move of another one made elsewhere is not overruled by it.
   * - Nothing moved: nothing is written or uploaded.
   */
  moveTask: (taskId: string, shownIds: readonly string[]) => {
    const { tasks } = get();
    const moved = tasks.find((task) => task.id === taskId);
    if (!moved) return;
    const siblings = tasks.filter((task) => task.listId === moved.listId).sort(byPlace);
    const pinnedAlike = new Set(siblings
      .filter((task) => task.pinned === moved.pinned && task.pinnedGlobally === moved.pinnedGlobally)
      .map((task) => task.id));
    const shown = shownIds.filter((id) => pinnedAlike.has(id));
    const place = shown.indexOf(taskId);
    if (place < 0) return;

    const orders = moveBetween(siblings, taskId, shown[place - 1], shown[place + 1]);
    if (orders.size === 0) return;
    const now = new Date();
    set((state) => ({
      tasks: state.tasks.map((task) => {
        const order = orders.get(task.id);
        if (order === undefined) return task;
        return task.id === taskId ? { ...task, order, updatedAt: now } : { ...task, order };
      }),
    }));
    saveState();
  },

  /**
   * Snoozes the reminders of these tasks until `until`: each alerts again then, instead of at its own time. The
   * reminder the person set is not changed. Says nothing itself; the caller tells the person (see reminderActions.ts).
   *
   * Robustness / pitfalls guarded against:
   * - A time that is not a real date, or that is not in the future: nothing changes (`snoozed` is 0), so a snooze can
   *   never make a reminder alert at once or be lost in the past.
   * - The same snooze arriving twice (two tabs, a double tap, a repeated message): a task already snoozed to exactly
   *   that time is counted but not written again, so the result is the same and its "last changed" stays put.
   * - A task completed or deleted since the reminder came: left alone and counted as `alreadyDone` or `missing`, so
   *   the caller can say why it was not snoozed.
   * - A reminder removed, or moved to a later time, since it came (a late tap on a message still on screen): left
   *   alone and counted as `changed`. Snoozing it would bring back a reminder the person took away, or hold back the
   *   new one until the snooze ends. With `expected` (the reminder time each message was for), any other change, also
   *   to another time that has passed, counts as `changed` too: only the reminder the person saw is snoozed.
   * - Saved at once, not after the usual short wait: the reminder is already marked as delivered, so a snooze lost to a
   *   crashed tab would mean no alert at all.
   * - Duplicate ids count once. The list is capped at MAX_SNOOZE_IDS, the most tasks the app holds, so a damaged
   *   message can't stall it and a real "snooze all" is never cut short.
   * - All tasks change in one `set`, so a save can't leave half of a "snooze all" done.
   * - The snoozed time stays after "last changed" (it is later than now), so the reminder rule that hides reminders
   *   older than the last edit can't swallow it.
   */
  snoozeTasks: (ids: readonly string[], until: Date, expected?: Readonly<Record<string, unknown>>) => {
    const result = { snoozed: 0, alreadyDone: 0, missing: 0, changed: 0 };
    const time = until instanceof Date ? until.getTime() : NaN;
    const now = new Date();
    if (!Number.isFinite(time) || time <= now.getTime()) return result;

    const wanted = new Set(ids.slice(0, MAX_SNOOZE_IDS));
    const byId = new Map(get().tasks.map((task) => [task.id, task]));
    const write = new Set<string>();
    for (const id of wanted) {
      const task = byId.get(id);
      if (!task) result.missing++;
      else if (task.completed) result.alreadyDone++;
      else if ((effectiveReminder(task)?.getTime() ?? Infinity) > now.getTime()) result.changed++; // no reminder, or not come yet
      else if (typeof expected?.[id] === 'number' && alertTime(task).time?.getTime() !== expected[id]) result.changed++; // not the one shown
      else {
        result.snoozed++;
        if (task.snoozedUntil?.getTime() !== time) write.add(id);
      }
    }
    if (write.size === 0) return result;

    set((state) => ({
      tasks: state.tasks.map((task) => (write.has(task.id) ? { ...task, snoozedUntil: new Date(time), updatedAt: now } : task)),
    }));
    saveState();
    flushWrites();
    return result;
  },
});

/** The most tasks one snooze can change: as many as the app can hold, so "snooze all" is never cut short */
export const MAX_SNOOZE_IDS = MAX_TASKS;
