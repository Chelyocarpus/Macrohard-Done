import { v4 as uuidv4 } from 'uuid';

/**
 * The one place new ids are made, for tasks, steps, lists, groups, tags, profiles and toasts alike.
 *
 * A random UUID (v4) comes from the browser's secure random source, so two devices that sync the same account
 * can't hand out the same id, which the old `Date.now()` plus `Math.random()` text could not promise.
 * Ids saved before this change keep their old shape and still work: nothing checks an id's format except the
 * profile id rule (`[A-Za-z0-9_-]{1,64}`), and a UUID is 36 characters of letters, digits and hyphens.
 */
export function generateId(): string {
  return uuidv4();
}

/** The longest id used for syncing. The server takes 100 characters for a reminder and 200 for an item. */
const MAX_ID = 100;
const SAFE_ID = new RegExp(`^[!-~]{1,${MAX_ID}}$`); // visible ASCII characters

/** A fast, non-cryptographic hash (cyrb53) */
function hash(text: string, seed: number): string {
  let h1 = 0xdeadbeef ^ seed;
  let h2 = 0x41c6ce57 ^ seed;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

/**
 * The id as it is, or, for one that the sync server would refuse (from an imported file: very long, or with unusual
 * characters), a short one made from it. The same id always gives the same one, so every place that refers to it, and every
 * device that imports the file, ends up with the same.
 */
export function safeId(id: string): string {
  return SAFE_ID.test(id) ? id : `import-${hash(id, 0)}-${hash(id, 1)}`;
}
