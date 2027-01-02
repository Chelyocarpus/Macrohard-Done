import { cleanData, type CleanData } from '../utils/backup.ts';
import { safeId } from '../utils/id.ts';

/**
 * A profile's data as the rows the sync server keeps: one per task, list, group, tag, time preset and hidden built-in preset.
 * Pure, so it can be unit-tested.
 */

/** In the order they are saved: what others point at comes first, so a save that stops halfway never leaves a task without its list */
const PARTS = [
  ['group', 'listGroups'], ['list', 'lists'], ['tag', 'categories'], ['preset', 'customTimePresets'], ['hidden_preset', 'disabledBuiltInPresets'], ['task', 'tasks'],
] as const satisfies readonly (readonly [string, keyof CleanData])[];
export type Kind = (typeof PARTS)[number][0];

/** The items by kind and id ("task:<id>"), each as JSON text */
export type Rows = ReadonlyMap<string, string>;
/** Kind and id in the form `Rows` uses */
export const rowKey = (kind: string, id: string) => `${kind}:${id}`;

export interface Change {
  kind: Kind;
  id: string;
  /** Null: the item was deleted */
  data: string | null;
}

/** The server takes no item over this many bytes, nor more items in one request than this */
const MAX_ITEM_BYTES = 1_000_000;
const MAX_ITEMS = 500;
/** So that one request is done well before the server's time limit, also over a slow connection */
const MAX_BATCH_CHARS = 1_000_000;

/** Cleans a profile's data the way syncing needs it. `renamed`: some ids had to be replaced. */
export function cleanForSync(data: CleanData, now: Date): { data: CleanData; renamed: boolean } {
  const cleaned = cleanData({ ...data }, now, true);
  return { data: cleaned.data, renamed: cleaned.counts.renamed > 0 };
}

/** The rows of cleaned data. The same data always gives the same texts, so comparing them tells what changed. */
export function toRows(data: CleanData): Map<string, string> {
  const rows = new Map<string, string>();
  for (const [kind, part] of PARTS) {
    for (const item of data[part]) rows.set(rowKey(kind, typeof item === 'string' ? item : item.id), typeof item === 'string' ? 'true' : JSON.stringify(item));
  }
  return rows;
}

/**
 * The data in rows, cleaned. A row that can't be read, or whose item has another id than the row, is left out here and stays as it
 * is on the server: the result is only compared with data that came from the same rows.
 */
export function fromRows(rows: Rows, now: Date): CleanData {
  const raw = Object.fromEntries(PARTS.map(([, part]) => [part, [] as unknown[]]));
  const partOf = new Map<string, string>(PARTS);
  for (const [key, text] of rows) {
    const split = key.indexOf(':');
    const [kind, id] = [key.slice(0, split), key.slice(split + 1)];
    const part = partOf.get(kind);
    if (!part || safeId(id) !== id) continue;
    if (kind === 'hidden_preset') {
      raw[part].push(id);
      continue;
    }
    try {
      const item: unknown = JSON.parse(text);
      if ((item as { id?: unknown } | null)?.id === id) raw[part].push(item);
    } catch { /* see above */ }
  }
  return cleanData(raw, now, true).data;
}

/** What has to be saved to get from `before` to `after`, in the order it should be saved: new and changed first, then deleted */
export function changesBetween(before: Rows, after: Rows): Change[] {
  const changes: Change[] = [];
  const list = (rows: Rows, kind: string, differs: (key: string, text: string) => boolean, data: (text: string) => string | null) => {
    for (const [key, text] of rows) {
      if (key.startsWith(`${kind}:`) && differs(key, text)) changes.push({ kind: kind as Kind, id: key.slice(kind.length + 1), data: data(text) });
    }
  };
  for (const [kind] of PARTS) list(after, kind, (key, text) => before.get(key) !== text, (text) => text);
  for (const [kind] of [...PARTS].reverse()) list(before, kind, (key) => !after.has(key), () => null);
  return changes;
}

export const sameRows = (one: Rows, other: Rows) => one.size === other.size && [...one].every(([key, text]) => other.get(key) === text);

const tooLarge = (text: string) => text.length * 3 > MAX_ITEM_BYTES && new TextEncoder().encode(text).length > MAX_ITEM_BYTES;

/** The changes in portions the server takes, without the items that are larger than it allows (`tooLarge`) */
export function inBatches(changes: readonly Change[]): { batches: Change[][]; tooLarge: Change[] } {
  const batches: Change[][] = [];
  const refused: Change[] = [];
  let chars = 0;
  for (const change of changes) {
    if (change.data !== null && tooLarge(change.data)) {
      refused.push(change);
      continue;
    }
    const size = change.data?.length ?? 0;
    const last = batches[batches.length - 1];
    if (last && last.length < MAX_ITEMS && chars + size <= MAX_BATCH_CHARS) {
      last.push(change);
      chars += size;
    } else {
      batches.push([change]);
      chars = size;
    }
  }
  return { batches, tooLarge: refused };
}
