import type { AppState, Category, SubTask, Task } from '../types/index.ts';
import { inOrder } from './listOrder.ts';
import { settleSnooze } from './reminderTime.ts';
import { normalizeCategoryName } from './tagName.ts';

/**
 * Joins the data of two windows of the app (a browser tab and the installed app, or two tabs) that each changed their
 * own copy. Used when another window saved while this one still had a change waiting to be saved: neither copy may
 * simply replace the other, or the other window's new tasks (or this one's last edit) would be lost.
 *
 * Both copies are compared with `base`, the saved data that both windows started from. So it is known what each window
 * changed, added and deleted, not only that the copies differ.
 *
 * Pure (no storage, no stores), so it can be unit-tested. The store applies it in `stores/task/windowSyncActions.ts`.
 *
 * Robustness / pitfalls guarded against:
 * - Created in one window: kept.
 * - Changed in one window only: that change is kept, whatever the times say.
 * - Changed in both: each detail is taken from the window that changed it, and one changed in both from the later change
 *   (`updatedAt`, or `movedAt` for its place). Equal or unreadable times: this window's version.
 * - Details of a task that only make sense together (how it repeats, see `TOGETHER`) are one detail: changed in both, all
 *   of them come from the later change. A due time needs a day, so the two are joined apart only while the task had a day
 *   all along (a new time here, another day there: both stay).
 * - The tags and steps of a task are joined one by one. A snooze goes when the join completes the task or moves its reminder.
 * - A task moved to another list in one window, while the other moved it within the old list: the move to the other list
 *   is kept, whichever was later. A place in a list it has left means nothing.
 * - Deleted in one window: it stays deleted. Only a task or step that the other window changed (more than its place) is
 *   kept: it can be deleted again, a lost edit can't be recovered.
 * - A repeating task completed in both: each window made a next occurrence. One is kept, and one that was worked on is
 *   never the one that goes, also when the other window had already dropped it.
 * - Two tags that end up with the same name: they become one, on the tasks of both. The app allows a name only once and
 *   would drop the second tag at the next start, and with it the tag on its tasks. A task that still has the tag that
 *   the other window already gave up for its namesake gets the namesake.
 * - Pointing at nothing: a list comes back if a task that is kept is in it, a list whose group is gone has no group, and
 *   deleted tags are taken off the tasks.
 * - Damaged data with the same id twice: one is kept, and joining never fails (a save waits for it, see stores/taskStore.ts).
 * - The inputs are never changed; items are reused as they are where nothing had to be joined.
 */

let adopting = false;

/**
 * Runs `work` (a change that merely copies what another window saved) and marks it as such while it runs, so the cloud
 * sync does not schedule an upload for it: the window that made the change uploads it, and two windows uploading the
 * same data at once would make one of them see a false conflict. The mark is cleared even if `work` throws.
 */
export function runAsAdopted<T>(work: () => T): T {
  adopting = true;
  try {
    return work();
  } finally {
    adopting = false;
  }
}

/** True while a change copied from another window is being applied (see `runAsAdopted`) */
export function isAdopting(): boolean {
  return adopting;
}

export type Data = Pick<AppState, 'tasks' | 'lists' | 'listGroups' | 'categories' | 'customTimePresets' | 'disabledBuiltInPresets'>;

interface Item {
  id: string;
  updatedAt?: Date;
  /** When the item was last put in another place by hand */
  movedAt?: Date;
}

function time(value: Date | undefined): number {
  const t = value instanceof Date ? value.getTime() : Number.NaN;
  return Number.isNaN(t) ? -Infinity : t;
}

const byId = <T extends Item>(items: readonly T[]) => new Map(items.map((item) => [item.id, item]));

/** Where an item stands among the others, not what it is */
const PLACE_KEYS = new Set(['order', 'groupId']);
const STAMP_KEYS = new Set(['updatedAt', 'movedAt']);

const valueOf = (item: Item, key: string) => (item as unknown as Record<string, unknown>)[key];
/** No value and null mean the same here (a list without a group has either) */
const sameValue = (one: unknown, other: unknown) => one === other || JSON.stringify(one ?? null) === JSON.stringify(other ?? null);
const keysOf = (...items: Item[]) => [...new Set(items.flatMap((item) => Object.keys(item)))].filter((key) => !STAMP_KEYS.has(key));
const changed = (item: Item, base: Item) => item !== base && keysOf(item, base).some((key) => !sameValue(valueOf(item, key), valueOf(base, key)));
/** Changed in more than its place: such a task is not given up when the other window deleted it */
const edited = (item: Item, base: Item) => item !== base && keysOf(item, base).some((key) => !PLACE_KEYS.has(key) && !sameValue(valueOf(item, key), valueOf(base, key)));

/**
 * One item that both copies hold, joined detail by detail. Without a `base` every difference counts as changed in both.
 * `changedAt`: what holds the times of the changes, for an item that has none of its own (a step: its task).
 */
function joinDetails<T extends Item>(base: T | undefined, mine: T, theirs: T, changedAt: readonly [Item, Item] = [mine, theirs]): T {
  const taken: Record<string, unknown> = {};
  for (const key of keysOf(mine, theirs)) {
    const [here, there] = [valueOf(mine, key), valueOf(theirs, key)];
    if (sameValue(here, there)) continue;
    if (base && sameValue(there, valueOf(base, key))) continue; // only this window changed it
    const stamp = PLACE_KEYS.has(key) ? 'movedAt' : 'updatedAt';
    const onlyThere = !!base && sameValue(here, valueOf(base, key));
    if (onlyThere || time(changedAt[1][stamp]) > time(changedAt[0][stamp])) taken[key] = there;
  }
  for (const stamp of ['updatedAt', 'movedAt'] as const) {
    if (time(theirs[stamp]) > time(mine[stamp])) taken[stamp] = theirs[stamp];
  }
  return Object.keys(taken).length === 0 ? mine : { ...mine, ...taken };
}

const DUE = ['dueDate', 'dueTime'];
/** Details of a task that only make sense together, so a join takes all of a group from the same window (but see joinTask for `DUE`) */
const TOGETHER: readonly (readonly string[])[] = [
  DUE,
  ['reminder', 'remindBefore'],
  ['repeat', 'repeatDays', 'repeatInterval', 'repeatAnchor'],
  ['completed', 'repeatSpawnedId'],
  ['myDay', 'myDayDate'],
  ['listId', 'order'],
];
/** Every detail that is not joined by itself: those above, and the two that are lists */
const NOT_SINGLE = new Set([...TOGETHER.flat(), 'categoryIds', 'steps']);

/** Values without an order of their own (tag ids, presets): whichever window added or removed one decides about it */
function joinSet(base: readonly string[], mine: readonly string[], theirs: readonly string[]): string[] {
  return [...new Set([...mine, ...theirs])].filter((value) => {
    const [before, here, there] = [base, mine, theirs].map((values) => values.includes(value));
    return here === before ? there : here;
  });
}

const listOf = <T>(value: readonly T[] | undefined): readonly T[] => (Array.isArray(value) ? value : []);

/** A task that both copies hold, joined detail by detail. Without a `base` nobody knows who changed what: the later one, whole. */
function joinTask(base: Task | undefined, mine: Task, theirs: Task): Task {
  const later = time(theirs.updatedAt) > time(mine.updatedAt);
  if (!base) return later ? theirs : mine;
  if (!changed(theirs, base)) return mine;
  if (!changed(mine, base)) return theirs;

  const differs = (task: Task, keys: readonly string[]) => keys.some((key) => !sameValue(valueOf(task, key), valueOf(base, key)));
  const joined: Record<string, unknown> = { ...mine, updatedAt: later ? theirs.updatedAt : mine.updatedAt };
  const hadDay = [base, mine, theirs].every((task) => task.dueDate);
  const groups = TOGETHER.filter((keys) => keys !== DUE || !hadDay);
  const single = [...keysOf(mine, theirs).filter((key) => !NOT_SINGLE.has(key)), ...(hadDay ? DUE : [])];
  for (const keys of [...groups, ...single.map((key) => [key])]) {
    if (!differs(theirs, keys)) continue;
    let takeTheirs = later;
    if (!differs(mine, keys)) takeTheirs = true;
    else if (keys.includes('listId') && differs(mine, ['listId']) !== differs(theirs, ['listId'])) takeTheirs = differs(theirs, ['listId']);
    if (takeTheirs) for (const key of keys) joined[key] = valueOf(theirs, key);
  }
  joined.categoryIds = joinSet(listOf(base.categoryIds), listOf(mine.categoryIds), listOf(theirs.categoryIds));
  const joinStep = (old: SubTask | undefined, here: SubTask, there: SubTask) => joinDetails<SubTask>(old, here, there, [mine, theirs]);
  joined.steps = joinItems<SubTask>(listOf(base.steps), listOf(mine.steps), listOf(theirs.steps), joinStep, true, later);

  const task = joined as unknown as Task;
  // The snooze was set on the reminder of the window it came from
  return settleSnooze(sameValue(task.snoozedUntil, mine.snoozedUntil) ? mine : theirs, task);
}

/** True when the items that both copies hold are in another order here than in `base` */
function reordered(items: readonly Item[], base: readonly Item[]): boolean {
  const [here, there] = [byId(items), byId(base)];
  const before = base.filter((item) => here.has(item.id));
  return items.filter((item) => there.has(item.id)).some((item, place) => item.id !== before[place]?.id);
}

const lastMove = (items: readonly Item[]) => items.reduce((last, item) => Math.max(last, time(item.movedAt)), -Infinity);

/**
 * One kind of data of both windows joined, as described at the top of this file. The result is in the order of the
 * window that put the items in order (the later one if both did); what only the other window has comes after that.
 * `join` joins an item that both hold. With `keepEdited` an item that one window changed stays when the other deleted it.
 * `theirsLater` says whose order is the later one, for items without a `movedAt` (steps).
 */
export function joinItems<T extends Item>(
  base: readonly T[],
  mine: readonly T[],
  theirs: readonly T[],
  join: (base: T | undefined, mine: T, theirs: T) => T = (old, here, there) => joinDetails(old, here, there),
  keepEdited = false,
  theirsLater = lastMove(theirs) > lastMove(mine),
): T[] {
  const [before, here, there] = [byId(base), byId(mine), byId(theirs)];
  const theirOrder = reordered(theirs, base) && (!reordered(mine, base) || theirsLater);
  const [first, second] = theirOrder ? [there, here] : [here, there];
  const joined: T[] = [];
  for (const id of new Set([...first.keys(), ...second.keys()])) {
    const [old, local, incoming] = [before.get(id), here.get(id), there.get(id)];
    if (local && incoming) {
      joined.push(join(old, local, incoming));
      continue;
    }
    const only = (local ?? incoming)!;
    if (!old || (keepEdited && edited(only, old))) joined.push(only); // otherwise the window that lacks it deleted it
  }
  return joined;
}

/**
 * True when `local` already holds everything `cloud` holds, so replacing the cloud copy with `local` loses none of it:
 * every task and tag is there and at least as new, the tags are in the same order (apart from those moved here since),
 * every list, group and time preset is there exactly as in the cloud,
 * every disabled built-in preset is disabled here too. Used by the sync engine to tell "this window already took in the
 * other window's upload" from "this window has not seen it".
 *
 * Robustness / pitfalls guarded against:
 * - Anything that differs in any way (a list renamed in the cloud, an older edit here, an item missing here) answers
 *   false, so the caller falls back to asking the person. A wrong "false" costs a question; a wrong "true" would cost data.
 * - Deletions: an item here that the cloud copy lacks is either new here or was deleted by the window that uploaded. It
 *   counts as new only when it was created after `since` (when this window last synced); an older one means a deletion
 *   would be undone, so the answer is false. The disabled presets must match exactly (they carry no dates).
 * - A creation time that can't be read counts as old (false), never as new.
 * - Known limit: two edits of one task with the same change time are not told apart.
 */
export function containsAll(local: Data, cloud: Data, since: number): boolean {
  const createdAfter = (item: Item) => {
    const created = (item as { createdAt?: Date }).createdAt;
    const t = created instanceof Date ? created.getTime() : Number.NaN;
    return !Number.isNaN(t) && t > since;
  };
  const extrasAreNew = <T extends Item>(mine: readonly T[], theirs: readonly T[]) => {
    const ids = new Set(theirs.map((item) => item.id));
    return mine.every((item) => ids.has(item.id) || createdAfter(item));
  };
  const asNew = <T extends Item>(mine: readonly T[], theirs: readonly T[]) => {
    const known = byId(mine);
    return theirs.every((item) => {
      const found = known.get(item.id);
      return !!found && time(found.updatedAt) >= time(item.updatedAt);
    });
  };
  const identical = <T extends Item>(mine: readonly T[], theirs: readonly T[]) => {
    const known = byId(mine);
    return theirs.every((item) => {
      const found = known.get(item.id);
      return !!found && JSON.stringify(found) === JSON.stringify(item);
    });
  };
  // Both copies hold their tags sorted. A tag moved here after the cloud copy's last move of it may stand elsewhere; the
  // others must be in the cloud's order, or the other window's move would be overwritten. Their order is compared, not
  // their numbers: those also change to make room for another tag (utils/listOrder.ts). A tag moved there
  // later than here was not taken in yet.
  const sameOrder = <T extends Item>(mine: readonly T[], theirs: readonly T[]) => {
    const [here, there] = [byId(mine), byId(theirs)];
    const movedHere = (id: string) => time(here.get(id)?.movedAt) > time(there.get(id)?.movedAt);
    const rest = theirs.filter((item) => !movedHere(item.id));
    const shared = mine.filter((item) => there.has(item.id) && !movedHere(item.id));
    const movedThere = theirs.some((item) => time(item.movedAt) > time(here.get(item.id)?.movedAt));
    return !movedThere && shared.length === rest.length && shared.every((item, place) => item.id === rest[place].id);
  };
  return asNew(local.tasks, cloud.tasks)
    && sameOrder(local.categories, cloud.categories)
    && asNew(local.categories, cloud.categories)
    && identical(local.lists, cloud.lists)
    && identical(local.listGroups, cloud.listGroups)
    && identical(local.customTimePresets, cloud.customTimePresets)
    && extrasAreNew(local.tasks, cloud.tasks)
    && extrasAreNew(local.categories, cloud.categories)
    && extrasAreNew(local.lists, cloud.lists)
    && extrasAreNew(local.listGroups, cloud.listGroups)
    && extrasAreNew(local.customTimePresets, cloud.customTimePresets)
    && local.disabledBuiltInPresets.length === cloud.disabledBuiltInPresets.length
    && cloud.disabledBuiltInPresets.every((id) => local.disabledBuiltInPresets.includes(id));
}

/** Still as it was made (completing a repeating task gives the next one the same two times). Unreadable times do not tell: no. */
export const untouched = (task: Task) => time(task.createdAt) !== -Infinity && time(task.updatedAt) === time(task.createdAt);

/**
 * The joined tasks with one next occurrence for a repeating task that was completed in both windows (each made its own).
 * The one that goes is as it was made; if both were worked on since, both stay.
 */
function withOneNextOccurrence(tasks: Task[], base: Data, local: Data, incoming: Data): Task[] {
  const [before, here, there, joined] = [base.tasks, local.tasks, incoming.tasks, tasks].map((items) => byId(items));
  // An occurrence from before both changes is no double, unless the other window already dropped it as one
  const known = (id: string, other: ReadonlyMap<string, Task>) => before.has(id) && other.has(id);
  const dropped = new Set<string>();
  const next = new Map<string, string>();
  for (const { id, completed, repeatSpawnedId } of tasks) {
    const [mine, theirs] = [here.get(id)?.repeatSpawnedId, there.get(id)?.repeatSpawnedId];
    if (!completed || !mine || !theirs || mine === theirs || known(mine, there) || known(theirs, here)) continue;
    const [chosen, other] = repeatSpawnedId === theirs ? [theirs, mine] : [mine, theirs];
    const [chosenTask, otherTask] = [joined.get(chosen), joined.get(other)];
    if (!otherTask) continue;
    if (chosenTask && untouched(otherTask)) dropped.add(other);
    else if (!chosenTask || untouched(chosenTask)) {
      dropped.add(chosen);
      next.set(id, other);
    }
  }
  if (dropped.size === 0) return tasks;
  return tasks.filter((task) => !dropped.has(task.id)).map((task) => (next.has(task.id) ? { ...task, repeatSpawnedId: next.get(task.id) } : task));
}

/**
 * For every tag whose name another tag has too: the id of the one that stays, the oldest (the same one in every window).
 * `gone`: the tags that the join no longer has. They get the one with their name that stays, if there is one.
 */
function sameNamedTags(tags: readonly Category[], gone: readonly Category[]): Map<string, string> {
  const created = (tag: Category) => (time(tag.createdAt) === -Infinity ? Infinity : time(tag.createdAt));
  const isNamed = (tag: Category) => typeof tag.name === 'string';
  const kept = new Map<string, Category>();
  for (const tag of tags.filter(isNamed)) {
    const name = normalizeCategoryName(tag.name);
    const known = kept.get(name);
    if (!known || created(tag) < created(known) || (created(tag) === created(known) && tag.id < known.id)) kept.set(name, tag);
  }
  const replacedBy = new Map<string, string>();
  for (const tag of [...tags, ...gone].filter(isNamed)) {
    const stays = kept.get(normalizeCategoryName(tag.name));
    if (stays && stays.id !== tag.id) replacedBy.set(tag.id, stays.id);
  }
  return replacedBy;
}

/** The data of both windows joined (see the top of this file). `base` is the saved data that both started from. */
export function mergeAppData(base: Data, local: Data, incoming: Data): Data {
  const tasks = withOneNextOccurrence(joinItems(base.tasks, local.tasks, incoming.tasks, joinTask, true), base, local, incoming);
  const lists = joinItems(base.lists, local.lists, incoming.lists);
  const listGroups = joinItems(base.listGroups, local.listGroups, incoming.listGroups);
  const allTags = joinItems(base.categories, local.categories, incoming.categories);
  const hasTag = byId(allTags);
  // By id first: a tag that was renamed counts with the name this window knows it by
  const gone = [...byId([...base.categories, ...incoming.categories, ...local.categories]).values()].filter((tag) => !hasTag.has(tag.id));
  const replacedBy = sameNamedTags(allTags, gone);
  const categories = inOrder(allTags.filter((tag) => !replacedBy.has(tag.id)));

  // A list deleted in one window while the other added or changed a task in it: the list comes back for that task
  const known = new Set(lists.map((list) => list.id));
  const needed = new Set(tasks.map((task) => task.listId));
  for (const list of [...local.lists, ...incoming.lists]) {
    if (known.has(list.id) || !needed.has(list.id)) continue;
    known.add(list.id);
    lists.push(list);
  }

  const groupIds = new Set(listGroups.map((group) => group.id));
  const tagIds = new Set(categories.map((tag) => tag.id));
  const realTags = (ids: readonly string[]) => [...new Set(ids.map((id) => replacedBy.get(id) ?? id))].filter((id) => tagIds.has(id));
  return {
    tasks: tasks.map((task) => (task.categoryIds?.some((id) => !tagIds.has(id)) ? { ...task, categoryIds: realTags(task.categoryIds) } : task)),
    lists: lists.map((list) => (list.groupId && !groupIds.has(list.groupId) ? { ...list, groupId: null } : list)),
    listGroups,
    categories,
    customTimePresets: joinItems(base.customTimePresets, local.customTimePresets, incoming.customTimePresets),
    disabledBuiltInPresets: joinSet(base.disabledBuiltInPresets, local.disabledBuiltInPresets, incoming.disabledBuiltInPresets),
  };
}
