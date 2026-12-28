import { readFileSync } from 'node:fs';

/** A file of this repository, by its path from the root (the tests are started there) */
export const readText = (path: string): string => readFileSync(path, 'utf8');
