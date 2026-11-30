/**
 * Compares the values of a form with the ones it started from. Shared by the autosave (does the form have anything to
 * save?) and by the task panel (did the task change behind the form's back, with nothing typed yet?), so both decide
 * "same" the same way.
 *
 * Dates are compared by time and lists by their members in any order. A value against nothing (null or undefined) is a
 * difference; null against undefined is also one (the form always uses undefined for "nothing").
 */
export function valuesDiffer(current: Record<string, unknown>, original: Record<string, unknown>): boolean {
  return differingKeys(current, original).length > 0;
}

/** The names of the values that differ (same rules as `valuesDiffer`) */
export function differingKeys(current: Record<string, unknown>, original: Record<string, unknown>): string[] {
  return Object.keys(current).filter((key) => {
    const currentValue = current[key];
    const originalValue = original[key];

    if (currentValue instanceof Date && originalValue instanceof Date) {
      return currentValue.getTime() !== originalValue.getTime();
    }
    if ((currentValue == null) !== (originalValue == null)) return true;
    if (Array.isArray(currentValue) && Array.isArray(originalValue)) {
      return JSON.stringify([...currentValue].sort()) !== JSON.stringify([...originalValue].sort());
    }
    return currentValue !== originalValue;
  });
}
