import { useCallback, useMemo, useState } from 'react';
import { pendingValues, settleEdits, shownValues, type FormEdits, type FormValues } from '../utils/liveForm.ts';

interface LiveForm<T extends FormValues> {
  /** What the fields show */
  values: T;
  /** What was changed in this form and is not saved yet, the way it is to be saved */
  pending: Partial<T>;
  change: <K extends keyof T>(key: K, value: T[K]) => void;
  /** Call after saving `pending`: it is not waiting any more, even when the store shows it in another form */
  written: (values: Partial<T>) => void;
}

/**
 * The state of a panel that changes something while others can change it too (see utils/liveForm.ts).
 * `saved` is what the store holds now; it must stay the same object until that changes. `resetKey` names what is being
 * edited: with a new one the form starts again.
 */
export function useLiveForm<T extends FormValues>(saved: T, resetKey: string, required: readonly (keyof T)[]): LiveForm<T> {
  const [state, setState] = useState<{ key: string; edits: FormEdits<T> }>({ key: resetKey, edits: {} });

  // Compared while drawing, not in an effect: every saved value is seen, and an old change is never drawn or saved
  const edits = settleEdits(state.key === resetKey ? state.edits : {}, saved);
  if (state.key !== resetKey || edits !== state.edits) setState({ key: resetKey, edits });

  const change = useCallback(<K extends keyof T>(key: K, value: T[K]) => {
    setState((now) => ({ ...now, edits: { ...now.edits, [key]: { value, saved: false } } }));
  }, []);

  const written = useCallback((done: Partial<T>) => {
    setState((now) => ({ ...now, edits: settleEdits(now.edits, done) }));
  }, []);

  const values = useMemo(() => shownValues(edits, saved), [edits, saved]);
  const pending = useMemo(() => pendingValues(edits, saved, required), [edits, saved, required]);
  return { values, pending, change, written };
}
