import { useId, useState } from 'react';
import { useEscapeKey } from './useEscapeKey.ts';

interface QuickAddHelpOptions {
  /** The help is open but out of sight (another panel covers the page), so it must not use up an Escape */
  hidden?: boolean;
  /** The browser's Back button closes the help first, for a host that Back closes too */
  back?: boolean;
}

/**
 * The help behind the "?" button, for the add bar and the Quick Add window. Escape closes only the help while it is
 * open. When the host itself closes (`active` turns false) the help closes with it, and stays closed the next time.
 */
export function useQuickAddHelp(active: boolean, { hidden = false, back = false }: QuickAddHelpOptions = {}) {
  const [wanted, setWanted] = useState(false);
  const id = useId();
  if (wanted && !active) setWanted(false);
  const open = wanted && active;
  useEscapeKey(open && !hidden, () => setWanted(false), { back });
  return { open, id, toggle: () => setWanted(!open) };
}
