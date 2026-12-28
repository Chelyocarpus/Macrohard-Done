/**
 * A form over something that can also change behind it (another window, sync) and that saves while you type.
 *
 * It does not keep a copy of everything. It keeps only what was changed in the form, and shows the saved values for the
 * rest. So a value changed elsewhere appears in the open form, and a save writes nothing but the form's own changes.
 */
export type FormValues = Record<string, string | boolean>;

/** A value changed in the form. `saved`: the saved values have held it since, so it is not waiting any more. */
export interface FormEdit<V = string | boolean> {
  value: V;
  saved: boolean;
}
export type FormEdits<T extends FormValues> = { [K in keyof T]?: FormEdit<T[K]> };

/** A value the way it is saved: text without the spaces around it */
export const tidy = <V extends string | boolean>(value: V): V => (typeof value === 'string' ? value.trim() as V : value);

const entries = <T extends FormValues>(edits: FormEdits<T>) => Object.entries(edits) as [keyof T, FormEdit<T[keyof T]>][];

/**
 * Marks the changes that the saved values hold by now. Returns the same object when there is nothing to mark.
 * From then on a different saved value is a later change made elsewhere, not one this form still has to overwrite.
 */
export function settleEdits<T extends FormValues>(edits: FormEdits<T>, saved: Partial<T>): FormEdits<T> {
  const settled = entries(edits).filter(([key, edit]) => !edit.saved && tidy(edit.value) === saved[key]);
  if (settled.length === 0) return edits;
  return { ...edits, ...Object.fromEntries(settled.map(([key, edit]) => [key, { ...edit, saved: true }])) };
}

/** What the fields show: what is typed (also right after it was saved, so a space at the end stays), else what is saved */
export function shownValues<T extends FormValues>(edits: FormEdits<T>, saved: T): T {
  const typed = entries(edits).filter(([key, edit]) => !edit.saved || tidy(edit.value) === saved[key]);
  return { ...saved, ...Object.fromEntries(typed.map(([key, edit]) => [key, edit.value])) };
}

/** What still has to be saved. A `required` text that is empty is left out: the saved one stays. */
export function pendingValues<T extends FormValues>(edits: FormEdits<T>, saved: T, required: readonly (keyof T)[] = []): Partial<T> {
  const waiting = entries(edits)
    .map(([key, edit]) => [key, edit.saved ? saved[key] : tidy(edit.value)] as const)
    .filter(([key, value]) => value !== saved[key] && !(value === '' && required.includes(key)));
  return Object.fromEntries(waiting) as Partial<T>;
}
