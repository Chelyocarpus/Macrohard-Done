import type { TaskList, ListGroup, Task } from '../../types/index.ts';
import { generateId } from '../../utils/storage.ts';
import { useToastStore } from '../toastStore.ts';
import { byPlace, moveBetween, moveTo } from '../../utils/listOrder.ts';
import type { StoreContext, TaskStore } from './types.ts';

/** The item with the changes, marked with the time. Nothing is marked when nothing differs, or an edit panel that saves unchanged fields would look like the later change. */
function edit<T extends { updatedAt?: Date }>(item: T, updates: Partial<T>): T {
  const differs = (Object.keys(updates) as (keyof T)[]).some((key) => item[key] !== updates[key]);
  return differs ? { ...item, ...updates, updatedAt: new Date() } : item;
}

const groupOf = (list: TaskList) => list.groupId || null;
/** The lists of a group (null: those outside any group), in order, without the built-in ones */
const listsOf = (lists: readonly TaskList[], groupId: string | null) => lists.filter((list) => !list.isSystem && groupOf(list) === groupId).sort(byPlace);
/** The `order` of something added at the end */
const lastOrder = (items: readonly { order: number }[]) => items.reduce((last, item) => Math.max(last, item.order), -1) + 1;

/**
 * The new `order` numbers after `moved` went to a place among `others`, which may be another group than the one it was in.
 * Normally only its own (see `moveBetween`).
 */
function ordersAt(others: readonly TaskList[], moved: TaskList, before: string | undefined, after: string | undefined): Map<string, number> {
  if (others.some((list) => list.id === moved.id)) return moveBetween(others, moved.id, before, after);
  const atEnd = new Map([[moved.id, lastOrder(others)]]);
  // Put last, it is moved from there to its place. Already in its place then means: last
  const orders = moveBetween([...others, moved], moved.id, before, after);
  return orders.size > 0 ? orders : atEnd;
}

/** List and list-group actions: creating, editing, ordering and moving lists and groups, and reading them back. */
export const createListActions = ({ set, get, saveState }: StoreContext): Pick<TaskStore, 'addList' | 'updateList' | 'deleteList' | 'duplicateList' | 'moveListToGroup' | 'moveListToPosition' | 'addGroup' | 'updateGroup' | 'deleteGroup' | 'moveGroup' | 'toggleGroupCollapsed' | 'getListsInGroup' | 'getGroupedLists' | 'getGroupForList'> => ({
  addList: (name: string, color?: string, emoji?: string, groupId?: string | null) => {
    const newList: TaskList = {
      id: generateId(),
      name,
      emoji,
      color,
      isSystem: false,
      taskCount: 0,
      groupId,
      order: lastOrder(listsOf(get().lists, groupId ?? null)),
      createdAt: new Date(),
    };

    set((state) => ({
      lists: [...state.lists, newList],
    }));
    saveState();
    
    // Show success toast
    useToastStore.getState().showSuccess('List created', `"${name}" list was created successfully`);
  },

  updateList: (id: string, updates: Partial<TaskList>) => {
    set((state) => ({
      lists: state.lists.map((list) =>
        list.id === id ? edit(list, updates) : list
      ),
    }));
    saveState();
  },

  /**
   * Removes a list with its tasks and offers "Undo".
   *
   * Robustness / pitfalls guarded against:
   * - Undo after the list's group was deleted meanwhile: the list comes back ungrouped.
   * - Undo pressed twice, or the list already back: nothing is added twice.
   * - Tasks that are already present (same id) are not duplicated.
   * - System lists and unknown ids are never removed.
   */
  deleteList: (id: string) => {
    const list = get().lists.find(l => l.id === id);
    if (!list || list.isSystem) return;
    const tasksInList = get().tasks.filter(task => task.listId === id);

    set((state) => ({
      lists: state.lists.filter((l) => l.id !== id),
      tasks: state.tasks.filter((task) => task.listId !== id),
    }));
    saveState();

    const taskCount = tasksInList.length;
    const description = taskCount > 0
      ? `"${list.name}" and ${taskCount} task${taskCount > 1 ? 's' : ''} were removed`
      : `"${list.name}" was removed`;
    useToastStore.getState().showUndo('List deleted', description, () => {
      if (get().lists.some((l) => l.id === list.id)) return;
      const groupStillExists = !list.groupId || get().listGroups.some((g) => g.id === list.groupId);
      const existingTaskIds = new Set(get().tasks.map((t) => t.id));
      set((state) => ({
        lists: [...state.lists, groupStillExists ? list : { ...list, groupId: null }],
        tasks: [...state.tasks, ...tasksInList.filter((t) => !existingTaskIds.has(t.id))],
      }));
      saveState();
    }, 10000);
  },

  /**
   * Copies a list with all its tasks and puts the copy right after the original, then offers "Undo".
   *
   * Robustness / pitfalls guarded against:
   * - Unknown id or a built-in list (My Day, Tasks, ...): nothing is copied and null is returned.
   * - The copy shares nothing with the original: new ids for the list, its tasks and their steps, and fresh arrays
   *   and dates, so editing one never changes the other.
   * - Everything is worked out inside one state update from the state at that moment, so a change made at the same
   *   time (a task added, a list moved) cannot leave the copy half-made or the orders clashing.
   * - Tasks that would show up twice are left out of the copy: My Day membership is not copied, and a finished
   *   repeating task does not point at the original's next occurrence.
   * - The name is made unique ("Groceries copy", "Groceries copy 2", ...) so copies can be told apart.
   * - Undo after the copy was already removed, or pressed twice: nothing happens the second time; and only
   *   the copy's own tasks are removed, never anything else.
   */
  duplicateList: (id: string) => {
    if (!get().lists.some((l) => l.id === id && !l.isSystem)) return null;

    const newListId = generateId();
    let copiedName = '';
    let copiedTaskIds: string[] = [];

    set((state) => {
      const original = state.lists.find((l) => l.id === id);
      if (!original || original.isSystem) return {};

      const taken = new Set(state.lists.map((l) => l.name));
      copiedName = `${original.name} copy`;
      for (let n = 2; taken.has(copiedName); n++) copiedName = `${original.name} copy ${n}`;

      const copiedTasks: Task[] = state.tasks
        .filter((task) => task.listId === id)
        .map((task) => ({
          ...task,
          id: generateId(),
          listId: newListId,
          myDay: false,
          myDayDate: undefined,
          repeatSpawnedId: undefined,
          repeatDays: task.repeatDays ? [...task.repeatDays] : undefined,
          categoryIds: [...task.categoryIds],
          steps: task.steps.map((step) => ({ ...step, id: generateId(), createdAt: new Date(step.createdAt) })),
          dueDate: task.dueDate ? new Date(task.dueDate) : undefined,
          reminder: task.reminder ? new Date(task.reminder) : undefined,
          createdAt: new Date(task.createdAt),
          updatedAt: new Date(task.updatedAt),
        }));
      copiedTaskIds = copiedTasks.map((task) => task.id);

      // Right after the original. The next ones only get new numbers when there is no room between them
      const siblings = listsOf(state.lists, groupOf(original));
      const next = siblings[siblings.findIndex((list) => list.id === id) + 1];
      const draft: TaskList = { ...original, id: newListId, name: copiedName, createdAt: new Date(), movedAt: undefined };
      const orders = ordersAt(siblings, draft, id, next?.id);
      const copy = { ...draft, order: orders.get(newListId) ?? original.order };
      const shifted = state.lists.map((list) => (orders.has(list.id) ? { ...list, order: orders.get(list.id)! } : list));

      return { lists: [...shifted, copy], tasks: [...state.tasks, ...copiedTasks] };
    });

    // Nothing was made (the list vanished between the check and the update)
    if (!copiedName) return null;
    saveState();

    const count = copiedTaskIds.length;
    const description = count > 0
      ? `"${copiedName}" was made with ${count} task${count > 1 ? 's' : ''}`
      : `"${copiedName}" was made`;
    useToastStore.getState().showUndo('List duplicated', description, () => {
      if (!get().lists.some((l) => l.id === newListId)) return;
      const copiedIds = new Set(copiedTaskIds);
      set((state) => ({
        lists: state.lists.filter((l) => l.id !== newListId),
        tasks: state.tasks.filter((task) => task.listId !== newListId || !copiedIds.has(task.id)),
      }));
      saveState();
    }, 10000);

    return newListId;
  },

  moveListToGroup: (listId: string, groupId: string | null) => get().moveListToPosition(listId, groupId),

  /**
   * Moves one list before or after another one, or to the end of a group. Only that list counts as moved, and normally only it
   * gets a new `order` (see `moveBetween`), so moving two different lists in two windows or on two devices is no conflict.
   *
   * Robustness / pitfalls guarded against:
   * - Stale ids: everything is read from the store at the moment of the move. A list that is gone or built in is not moved; next
   *   to a list that is gone, or to a group that is gone, it does not go either.
   * - A list without a group has `groupId` undefined or null: both are the same place.
   * - No room between the two neighbours: the next ones get new numbers too. Only the moved one counts as moved, so a move of
   *   another one made elsewhere is not overruled by it.
   * - Already there: nothing is written or uploaded.
   */
  moveListToPosition: (listId: string, targetGroupId: string | null, beforeListId?: string, afterListId?: string) => {
    const { lists, listGroups } = get();
    const moved = lists.find((list) => list.id === listId);
    if (!moved || moved.isSystem || (targetGroupId !== null && !listGroups.some((group) => group.id === targetGroupId))) return;
    const others = listsOf(lists, targetGroupId);
    const rest = others.filter((list) => list.id !== listId);
    const neighbour = beforeListId ?? afterListId;
    const found = rest.findIndex((list) => list.id === neighbour);
    if (neighbour !== undefined && found < 0) return;
    const place = neighbour === undefined ? rest.length : beforeListId !== undefined ? found : found + 1;
    const orders = ordersAt(others, moved, rest[place - 1]?.id, rest[place]?.id);
    if (orders.size === 0) return;
    const now = new Date();
    set((state) => ({
      lists: state.lists.map((list) => {
        const order = orders.get(list.id);
        if (order === undefined) return list;
        return list.id === listId ? { ...list, groupId: targetGroupId, order, movedAt: now } : { ...list, order };
      }),
    }));
    saveState();
  },

  addGroup: (name: string, color?: string, emoji?: string, overrideListIcons?: boolean) => {
    const newGroup: ListGroup = {
      id: generateId(),
      name,
      emoji,
      color,
      collapsed: false,
      order: lastOrder(get().listGroups),
      overrideListIcons: overrideListIcons || false,
      createdAt: new Date(),
    };

    set((state) => ({
      listGroups: [...state.listGroups, newGroup],
    }));
    saveState();
    
    // Show success toast
    useToastStore.getState().showSuccess('Group created', `"${name}" group was created successfully`);
  },

  updateGroup: (id: string, updates: Partial<ListGroup>) => {
    set((state) => ({
      listGroups: state.listGroups.map((group) =>
        group.id === id ? edit(group, updates) : group
      ),
    }));
    saveState();
  },

  deleteGroup: (id: string, moveListsToGroupId?: string | null) => {
    const group = get().listGroups.find(g => g.id === id);
    const groupName = group?.name || 'Group';
    const target = moveListsToGroupId || null;
    // They keep their order among themselves, after the lists that are there already
    const listsInGroup = get().lists.filter((list) => list.groupId === id).sort(byPlace);
    const first = lastOrder(listsOf(get().lists, target));
    const orders = new Map(listsInGroup.map((list, index) => [list.id, first + index]));
    const movedAt = new Date();
    
    set((state) => ({
      listGroups: state.listGroups.filter((group) => group.id !== id),
      lists: state.lists.map((list) =>
        list.groupId === id ? { ...list, groupId: target, order: orders.get(list.id) ?? list.order, movedAt } : list
      ),
    }));
    saveState();
    
    // Show info toast
    const listCount = listsInGroup.length;
    if (listCount > 0) {
      useToastStore.getState().showInfo(
        'Group deleted', 
        `"${groupName}" was removed. ${listCount} list${listCount > 1 ? 's' : ''} moved`
      );
    } else {
      useToastStore.getState().showInfo('Group deleted', `"${groupName}" was removed`);
    }
  },

  /**
   * Puts a group in the place of another one (dragging its heading, or "Move up" / "Move down" in its menu).
   *
   * Robustness / pitfalls guarded against:
   * - Stale order: the order is read from the store at the moment of the drop, so a group added or removed meanwhile
   *   (another tab, sync) is kept, and a group that is gone changes nothing.
   * - Clashing order numbers (left by a removed group): the next groups get new numbers too, but only the moved one counts as
   *   moved, so a move of another one made elsewhere is not overruled by it.
   * - Dropped on itself: nothing is written or uploaded.
   */
  moveGroup: (id: string, overId: string) => {
    const groups = [...get().listGroups].sort(byPlace);
    const next = moveTo(groups.map((group) => group.id), id, overId);
    if (!next) return;
    const place = next.indexOf(id);
    const orders = moveBetween(groups, id, next[place - 1], next[place + 1]);
    const now = new Date();
    set((state) => ({
      listGroups: state.listGroups.map((group) => {
        const order = orders.get(group.id);
        if (order === undefined) return group;
        return group.id === id ? { ...group, order, movedAt: now } : { ...group, order };
      }),
    }));
    saveState();
  },

  toggleGroupCollapsed: (id: string) => {
    set((state) => ({
      listGroups: state.listGroups.map((group) =>
        group.id === id ? edit(group, { collapsed: !group.collapsed }) : group
      ),
    }));
    saveState();
  },

  getListsInGroup: (groupId: string | null) => {
    return listsOf(get().lists, groupId);
  },

  getGroupedLists: () => {
    const { lists, listGroups } = get();
    const customLists = lists.filter(list => !list.isSystem);
    const sortedGroups = [...listGroups].sort(byPlace);
    const ungroupedLists = customLists
      .filter((list) => !list.groupId)
      .sort(byPlace);

    const result: { group: ListGroup | null; lists: TaskList[] }[] = [];

    // Add ungrouped lists first
    if (ungroupedLists.length > 0) {
      result.push({ group: null, lists: ungroupedLists });
    }

    // Add grouped lists
    sortedGroups.forEach((group) => {
      const groupLists = customLists
        .filter((list) => list.groupId === group.id)
        .sort(byPlace);
      result.push({ group, lists: groupLists });
    });

    return result;
  },

  getGroupForList: (listId: string) => {
    const { lists, listGroups } = get();
    const list = lists.find(l => l.id === listId);
    if (!list || !list.groupId) return null;
    return listGroups.find(g => g.id === list.groupId) || null;
  },
});
