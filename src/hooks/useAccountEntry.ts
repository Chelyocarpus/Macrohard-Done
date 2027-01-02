import { useSyncStore } from '../stores/syncStore.ts';
import { useUiStore } from '../stores/uiStore.ts';

export interface AccountEntry {
  /** Signed in or out (the entry is not offered at all when the app has no sync) */
  signedIn: boolean;
  /** "Sign in", or the email / GitHub name */
  label: string;
  /** A short second line when the account needs a look (a data conflict, a sync problem), else null */
  attention: string | null;
  /** The sync state in a few words ("Syncing…", "Up to date"), or null when there is nothing to say */
  status: string | null;
  /** Opens the account dialog: the sign-in form when signed out, the account (sync, sign out, switch) when signed in. */
  open: () => void;
}

/** What the sidebar's account entry shows and does. Null when sync is not available (phase 'off'): no entry then. */
export function useAccountEntry(): AccountEntry | null {
  const phase = useSyncStore((s) => s.phase);
  const identity = useSyncStore((s) => s.identity);
  const email = useSyncStore((s) => s.email);
  if (phase === 'off') return null;
  // Signed in = an account is known; a sync error before one exists (the service could not load) is still "Sign in"
  if (!identity) {
    return { signedIn: false, label: 'Sign in', attention: null, status: null, open: () => useUiStore.getState().setSignInOpen(true) };
  }
  const attention = phase === 'conflict' ? 'Choose which data to keep' : phase === 'deleted' ? 'Profile deleted elsewhere' : phase === 'needs-plan' ? 'Sync plan needed' : phase === 'error' ? 'Not synced' : phase === 'unknown' ? 'Last upload not confirmed' : null;
  const status = phase === 'syncing' ? 'Syncing…' : phase === 'idle' ? 'Up to date' : null;
  return {
    signedIn: true,
    label: identity?.label ?? email ?? 'Account',
    attention,
    status,
    open: () => useUiStore.getState().setSignInOpen(true),
  };
}
