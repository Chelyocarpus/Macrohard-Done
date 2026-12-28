import type { AppState } from '../types/index.ts';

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
 * - Changed in both: of a list, group, tag or time preset each detail is taken from the window that changed it, and one
 *   changed in both from the later change (`updatedAt`, or `movedAt` for its place). A task is taken whole, the one
 *   changed last, because its details depend on each other (a due time needs a day). Equal or unreadable times: this
 *   window's version.
 * - Deleted in one window: it stays deleted. Only a task that the other window changed (more than its place) is kept: it
 *   can be deleted again, a lost edit can't be recovered.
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

/** One item that both copies hold, joined detail by detail. Without a `base` every difference counts as changed in both. */
function joinDetails<T extends Item>(base: T | undefined, mine: T, theirs: T): T {
  const taken: Record<string, unknown> = {};
  for (const key of keysOf(mine, theirs)) {
    const [here, there] = [valueOf(mine, key), valueOf(theirs, key)];
    if (sameValue(here, there)) continue;
    if (base && sameValue(there, valueOf(base, key))) continue; // only this window changed it
    const stamp = PLACE_KEYS.has(key) ? 'movedAt' : 'updatedAt';
    const onlyThere = !!base && sameValue(here, valueOf(base, key));
    if (onlyThere || time(theirs[stamp]) > time(mine[stamp])) taken[key] = there;
  }
  for (const stamp of ['updatedAt', 'movedAt'] as const) {
    if (time(theirs[stamp]) > time(mine[stamp])) taken[stamp] = theirs[stamp];
  }
  return Object.keys(taken).length === 0 ? mine : { ...mine, ...taken };
}

/** A task that both copies hold, taken whole */
function joinWhole<T extends Item>(base: T | undefined, mine: T, theirs: T): T {
  if (base && !changed(theirs, base)) return mine;
  if (base && !changed(mine, base)) return theirs;
  return time(theirs.updatedAt) > time(mine.updatedAt) ? theirs : mine;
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
 */
export function joinItems<T extends Item>(
  base: readonly T[],
  mine: readonly T[],
  theirs: readonly T[],
  areTasks = false,
): T[] {
  const join = areTasks ? joinWhole<T> : joinDetails<T>;
  const [before, here, there] = [byId(base), byId(mine), byId(theirs)];
  const theirOrder = reordered(theirs, base) && (!reordered(mine, base) || lastMove(theirs) > lastMove(mine));
  const [first, second] = theirOrder ? [there, here] : [here, there];
  const joined: T[] = [];
  for (const id of new Set([...first.keys(), ...second.keys()])) {
    const [old, local, incoming] = [before.get(id), here.get(id), there.get(id)];
    if (local && incoming) {
      joined.push(join(old, local, incoming));
      continue;
    }
    const only = (local ?? incoming)!;
    if (!old || (areTasks && edited(only, old))) joined.push(only); // otherwise the window that lacks it deleted it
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
  // The order of tags is only their place in the array. A tag moved here after the cloud copy's last move of it may stand
  // elsewhere; the others must be in the cloud's order, or the other window's order would be overwritten.
  const sameOrder = <T extends Item>(mine: readonly T[], theirs: readonly T[]) => {
    const [here, there] = [byId(mine), byId(theirs)];
    const movedHere = (id: string) => time(here.get(id)?.movedAt) > time(there.get(id)?.movedAt);
    const rest = theirs.filter((item) => !movedHere(item.id));
    const shared = mine.filter((item) => there.has(item.id) && !movedHere(item.id));
    return shared.length === rest.length && shared.every((item, place) => item.id === rest[place].id);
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

/** The data of both windows joined (see the top of this file). `base` is the saved data that both started from. */
export function mergeAppData(base: Data, local: Data, incoming: Data): Data {
  const tasks = joinItems(base.tasks, local.tasks, incoming.tasks, true);
  const lists = joinItems(base.lists, local.lists, incoming.lists);
  const listGroups = joinItems(base.listGroups, local.listGroups, incoming.listGroups);
  const categories = joinItems(base.categories, local.categories, incoming.categories);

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
  return {
    tasks: tasks.map((task) => (task.categoryIds?.some((id) => !tagIds.has(id)) ? { ...task, categoryIds: task.categoryIds.filter((id) => tagIds.has(id)) } : task)),
    lists: lists.map((list) => (list.groupId && !groupIds.has(list.groupId) ? { ...list, groupId: null } : list)),
    listGroups,
    categories,
    customTimePresets: joinItems(base.customTimePresets, local.customTimePresets, incoming.customTimePresets),
    // Whichever window switched a built-in preset on or off decides about it
    disabledBuiltInPresets: [...new Set([...local.disabledBuiltInPresets, ...incoming.disabledBuiltInPresets])].filter((id) => {
      const [before, here, there] = [base, local, incoming].map((data) => data.disabledBuiltInPresets.includes(id));
      return here === before ? there : here;
    }),
  };
}
