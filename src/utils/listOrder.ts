/**
 * The ids in their new order after `id` was dropped on `overId`: it takes that place and the ones in between move up or
 * down by one. Returns null when nothing changes (dropped on itself, or one of the two is gone).
 */
export function moveTo(ids: readonly string[], id: string, overId: string): string[] | null {
  const from = ids.indexOf(id);
  const to = ids.indexOf(overId);
  if (from < 0 || to < 0 || from === to) return null;
  const next = [...ids];
  next.splice(from, 1);
  next.splice(to, 0, id);
  return next;
}

/**
 * The ids of a list's siblings in their new order after moving `id` one place up (`-1`) or down (`1`).
 * Returns null when the move is not possible (the list is not there, or already first/last), so the caller can leave
 * the order untouched and the menu can switch the item off.
 */
export function moveWithin(ids: readonly string[], id: string, delta: -1 | 1): string[] | null {
  const from = ids.indexOf(id);
  const to = from + delta;
  if (from < 0 || to < 0 || to >= ids.length) return null;
  const next = [...ids];
  [next[from], next[to]] = [next[to], next[from]];
  return next;
}

/** Compares by `order`; equal numbers by id, so every window and device shows the same */
export function byPlace(one: { id: string; order: number }, other: { id: string; order: number }): number {
  return one.order - other.order || (one.id < other.id ? -1 : one.id > other.id ? 1 : 0);
}

/** A number that can be an `order`. False for the huge ones a damaged file can hold, where adding 1 may change nothing. */
export const isOrder = (value: unknown): value is number => typeof value === 'number' && Math.abs(value) < 2 ** 40;

/** A number between two others, or past the one that is there. Null when none fits in (equal, too close or too large). */
function numberBetween(before: number | undefined, after: number | undefined): number | null {
  const number = before === undefined ? (after ?? 1) - 1 : after === undefined ? before + 1 : before + (after - before) / 2;
  const fits = Number.isFinite(number) && (before === undefined || number > before) && (after === undefined || number < after);
  return fits ? number : null;
}

/** `count` rising numbers between two others, or from the first one up by 1 when there is no second. Null when they don't fit. */
function numbersBetween(before: number, after: number | undefined, count: number): number[] | null {
  const step = after === undefined ? 1 : (after - before) / (count + 1);
  const numbers = Array.from({ length: count }, (_, index) => before + step * (index + 1));
  const rising = [before, ...numbers, ...(after === undefined ? [] : [after])];
  return rising.every((number, index) => Number.isFinite(number) && (index === 0 || number > rising[index - 1])) ? numbers : null;
}

/**
 * The new `order` numbers after `id` was put between `before` and `after` (ids; missing at an end). `items` are all the
 * siblings as they stand now, in order. The result holds the moved item, and others only if their number changes too.
 * Normally it is the moved one alone, which gets a number between its neighbours, so a move on another device or in
 * another window touches none of the same items.
 *
 * Pitfalls guarded against:
 * - Already between the two, or gone: nothing changes.
 * - Siblings out of sight between the two neighbours (found by no search, finished): they stay, and each gap between
 *   them is tried, the nearest to the neighbour it was moved past first. So equal numbers among them don't matter.
 * - No room in any of those gaps (equal numbers, or the same gap was halved some 50 times): the ones after it make room,
 *   no more of them than needed, and keep their order. All others keep their numbers, so a move made in another window at
 *   the same time still lands where it was meant to. The caller gives only the moved item a new time, or a real move of
 *   one that made room would lose to it (utils/windowSync.ts).
 * - Numbers so large that adding 1 changes nothing (a damaged file): all are numbered again from 0.
 * - Neighbours that are no longer there, or no longer in this order: the item goes next to one of them. Which one it was
 *   moved past can't be told any more when it stands between them now.
 */
export function moveBetween(
  items: readonly { id: string; order: number }[],
  id: string,
  before: string | undefined,
  after: string | undefined,
): Map<string, number> {
  const from = items.findIndex((item) => item.id === id);
  if (from < 0) return new Map();
  const rest = items.filter((item) => item.id !== id);
  const placeOf = (other: string | undefined) => rest.findIndex((item) => item.id === other);

  // Gap n is the one before rest[n]. The item may go in any from `first` to `last`; it is in gap `from` now.
  const first = placeOf(before) + 1;
  const last = placeOf(after) < 0 ? rest.length : placeOf(after);
  if (from >= first && from <= last) return new Map();
  const [start, step] = from > last ? [last, -1] : [first, 1];
  const end = from > last ? Math.min(first, last) : Math.max(first, last);

  for (let gap = start; gap !== end + step; gap += step) {
    const order = numberBetween(rest[gap - 1]?.order, rest[gap]?.order);
    if (order !== null) return new Map([[id, order]]);
  }
  // No gap has room. (At the very top there always is, unless the numbers are too large, so `lower` is there.)
  const lower = rest[start - 1]?.order;
  for (let stop = start + 1; lower !== undefined && stop <= rest.length; stop++) {
    const numbers = numbersBetween(lower, rest[stop]?.order, stop - start + 1);
    if (numbers) return new Map([items[from], ...rest.slice(start, stop)].map((item, index) => [item.id, numbers[index]]));
  }
  const all = [...rest.slice(0, start), items[from], ...rest.slice(start)];
  return new Map(all.flatMap((item, place) => (item.order === place && item.id !== id ? [] : [[item.id, place] as const])));
}

/**
 * Sorted by `order` (see `byPlace`). When one has no usable number (`isOrder`), all are numbered by the place they are in.
 */
export function inOrder<T extends { id: string; order?: number }>(items: readonly T[]): (T & { order: number })[] {
  if (!items.every((item): item is T & { order: number } => isOrder(item.order))) {
    return items.map((item, place) => ({ ...item, order: place }));
  }
  return [...items].sort(byPlace);
}
