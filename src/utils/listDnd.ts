import { closestCenter, pointerWithin, type CollisionDetection } from '@dnd-kit/core';

/** Ids of whole groups being put in order. Their headings are drop targets for lists too, under "group-<id>". */
const GROUP_ORDER_PREFIX = 'sort-group-';
export const groupOrderId = (groupId: string): string => `${GROUP_ORDER_PREFIX}${groupId}`;
/** The group's own id, or null when this is not a group being put in order (a list) */
export const groupIdFromOrderId = (id: string): string | null => (id.startsWith(GROUP_ORDER_PREFIX) ? id.slice(GROUP_ORDER_PREFIX.length) : null);

interface RowSpan { id: string; top: number; bottom: number }

/**
 * Whose place the dragged row takes: the furthest row it covers at least half of, going by the edge in front (its top on
 * the way up, its bottom on the way down). Not by the pointer or the middle: an open group can be very tall, and would
 * have to travel its own height before a neighbour makes room. Its own id means it stays where it is.
 */
export function rowToReplace(rows: readonly RowSpan[], activeId: string, dragged: { top: number; bottom: number }): string | null {
  const own = rows.find((row) => row.id === activeId);
  if (!own) return null;
  const middle = (row: RowSpan) => (row.top + row.bottom) / 2;
  let best = own;
  for (const row of rows) {
    if (row.top < own.top && dragged.top < middle(row) && (best === own || row.top < best.top)) best = row;
    if (row.top > own.top && dragged.bottom > middle(row) && (best === own || row.top > best.top)) best = row;
  }
  return best.id;
}

/** For rows in one column that are only put in order (tags, whole groups) */
export const rowOrderCollision: CollisionDetection = ({ active, collisionRect, droppableContainers, droppableRects }) => {
  const rows = droppableContainers.flatMap(({ id }) => {
    const rect = droppableRects.get(id);
    return rect ? [{ id: String(id), top: rect.top, bottom: rect.bottom }] : [];
  });
  const id = rowToReplace(rows, String(active.id), collisionRect);
  return id === null ? [] : [{ id }];
};

/** Id of the "take it out of its group" target that shows while a grouped list is being dragged. */
export const UNGROUP_TARGET_ID = 'ungroup-target';

export type ListDropAction =
  | { kind: 'position'; groupId: string | null; beforeListId?: string; afterListId?: string }
  | { kind: 'group'; groupId: string | null };

interface DropData {
  type?: string;
  groupId?: string | null;
  beforeListId?: string;
  afterListId?: string;
}

interface ResolveInput {
  activeId: string;
  overId: string;
  overData?: DropData;
  lists: ReadonlyArray<{ id: string; groupId?: string | null }>;
  /** Vertical centre of the dragged row and of the row it is over: decides "before" or "after" */
  activeCenterY?: number;
  overCenterY?: number;
}

/**
 * Turns "this list was dropped on that" into one move, or null when nothing should change.
 * A row, a thin gap between rows, a group heading and the ungroup target can all be dropped on.
 */
export function resolveListDrop(input: ResolveInput): ListDropAction | null {
  const { activeId, overId, overData, lists, activeCenterY, overCenterY } = input;
  if (activeId === overId) return null;
  if (!lists.some((list) => list.id === activeId)) return null;

  if (overId === UNGROUP_TARGET_ID) return { kind: 'group', groupId: null };

  if (overData?.type === 'position') {
    // Dropping next to itself changes nothing
    if (overData.beforeListId === activeId || overData.afterListId === activeId) return null;
    return {
      kind: 'position',
      groupId: overData.groupId ?? null,
      beforeListId: overData.beforeListId,
      afterListId: overData.afterListId,
    };
  }

  // A group heading ("group-<id>") or the ungrouped area ("group-null"): at the end of that group
  if (overId.startsWith('group-')) {
    const groupId = overId.slice('group-'.length);
    return { kind: 'group', groupId: groupId === 'null' ? null : groupId };
  }

  // A list row: next to it, in whatever group it is in. The half of the row the pointer is in decides before or after.
  const overList = lists.find((list) => list.id === overId);
  if (!overList) return null;
  const after = activeCenterY !== undefined && overCenterY !== undefined && activeCenterY > overCenterY;
  return {
    kind: 'position',
    groupId: overList.groupId ?? null,
    beforeListId: after ? undefined : overList.id,
    afterListId: after ? overList.id : undefined,
  };
}

/** Lower number wins when the pointer is over several drop targets at once. */
function rank(id: string): number {
  if (id === UNGROUP_TARGET_ID) return 0;
  if (id === 'group-null') return 4; // the whole ungrouped area: only when no row is under the pointer
  if (id.startsWith('group-')) return 3; // a group heading
  if (id.startsWith('drop-')) return 2; // a thin gap between rows
  return 1; // a list row
}

/**
 * Picks the target under the pointer (the nearest centre was too eager to pick a row far from where the pointer is,
 * and the thin gaps could hardly be hit). Falls back to the nearest centre when the pointer is over nothing.
 */
export const listCollisionDetection: CollisionDetection = (all) => {
  // A group only trades places with groups, and a list is never dropped on a group as a whole
  const movingGroup = groupIdFromOrderId(String(all.active.id)) !== null;
  const args = { ...all, droppableContainers: all.droppableContainers.filter(({ id }) => (groupIdFromOrderId(String(id)) !== null) === movingGroup) };
  if (movingGroup) return rowOrderCollision(args);
  const hits = pointerWithin(args);
  if (hits.length === 0) return closestCenter(args);
  return [...hits].sort((a, b) => rank(String(a.id)) - rank(String(b.id))).slice(0, 1);
};
