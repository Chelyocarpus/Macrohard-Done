import type { AppState } from '../types/index.ts';

/**
 * Joins the data of two windows of the app (a browser tab and the installed app, or two tabs) that each changed their
 * own copy. Used when another window saved while this one still had a change waiting to be saved: neither copy may
 * simply replace the other, or the other window's new tasks (or this one's last edit) would be lost.
 *
 * Pure (no storage, no stores), so it can be unit-tested. The store applies it in `stores/task/windowSyncActions.ts`.
 *
 * Robustness / pitfalls guarded against:
 * - A task, list, tag or group that exists in only one copy is kept: nothing created in either window is lost.
 * - The same item in both copies: the one changed last wins (`updatedAt`). Items without that stamp (lists, groups,
 *   time presets) and the order of tags carry no time. There this window wins if it changed that kind of data since its
 *   last save; if it did not (only a task was edited here), the other window's version and order are kept.
 * - An item with an unreadable change time never wins by accident: it counts as "not newer".
 * - Known limit: a copy has no record of what was deleted, so an item deleted in one window and still present in the other
 *   comes back. Coming back is the safe side: a deleted task can be deleted again, a lost one can't be recovered.
 * - The inputs are never changed; items are reused as they are (no copying of large lists beyond the result array).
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

type Data =Pick<AppState, 'tasks' | 'lists' | 'listGroups' | 'categories' | 'customTimePresets' | 'disabledBuiltInPresets'>;

interface Item {
  id: string;
  updatedAt?: Date;
}

function time(value: Date | undefined): number {
  const t = value instanceof Date ? value.getTime() : Number.NaN;
  return Number.isNaN(t) ? -Infinity : t;
}

/** Everything in `local` (kept in its order), then what only `incoming` has. For an item in both, the newer one, or else `local`'s. */
export function mergeById<T extends Item>(local: readonly T[], incoming: readonly T[]): T[] {
  const incomingById = new Map<string, T>();
  for (const item of incoming) if (!incomingById.has(item.id)) incomingById.set(item.id, item);

  const seen = new Set<string>();
  const merged: T[] = [];
  for (const item of local) {
    seen.add(item.id);
    const other = incomingById.get(item.id);
    merged.push(other && time(other.updatedAt) > time(item.updatedAt) ? other : item);
  }
  for (const item of incoming) {
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    merged.push(item);
  }
  return merged;
}

/**
 * True when `local` already holds everything `cloud` holds, so replacing the cloud copy with `local` loses none of it:
 * every task and tag is there and at least as new, the tags are in the same order, every list, group and time preset is there exactly as in the cloud,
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
  const index = <T extends Item>(items: readonly T[]) => new Map(items.map((item) => [item.id, item]));
  const asNew = <T extends Item>(mine: readonly T[], theirs: readonly T[]) => {
    const byId = index(mine);
    return theirs.every((item) => {
      const found = byId.get(item.id);
      return !!found && time(found.updatedAt) >= time(item.updatedAt);
    });
  };
  const identical = <T extends Item>(mine: readonly T[], theirs: readonly T[]) => {
    const byId = index(mine);
    return theirs.every((item) => {
      const found = byId.get(item.id);
      return !!found && JSON.stringify(found) === JSON.stringify(item);
    });
  };
  // Tags are put in order by hand, and that order is only their place in the array
  const sameOrder = <T extends Item>(mine: readonly T[], theirs: readonly T[]) => {
    const known = index(theirs);
    const shared = mine.filter((item) => known.has(item.id));
    return shared.length === theirs.length && shared.every((item, place) => item.id === theirs[place].id);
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

/** The kinds of data in the app's state, each one array that is replaced whenever something in it changes */
export type DataPart = keyof Data;

/** The data of both windows joined (see the notes above). `changedHere` says which parts have changes not saved yet. */
export function mergeAppData(local: Data, incoming: Data, changedHere: (part: DataPart) => boolean = () => true): Data {
  /** The first copy gives the order, and wins where the times are equal or missing */
  const merge = <T extends Item>(part: DataPart, mine: readonly T[], theirs: readonly T[]) =>
    changedHere(part) ? mergeById(mine, theirs) : mergeById(theirs, mine);
  return {
    tasks: mergeById(local.tasks, incoming.tasks),
    lists: merge('lists', local.lists, incoming.lists),
    listGroups: merge('listGroups', local.listGroups, incoming.listGroups),
    categories: merge('categories', local.categories, incoming.categories),
    customTimePresets: merge('customTimePresets', local.customTimePresets, incoming.customTimePresets),
    disabledBuiltInPresets: [...new Set([...local.disabledBuiltInPresets, ...incoming.disabledBuiltInPresets])],
  };
}
