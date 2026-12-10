import { useRef, useState } from 'react';
import { TriangleAlert } from 'lucide-react';
import { useEscapeKey } from '../hooks/useEscapeKey.ts';
import { useSyncStore } from '../stores/syncStore.ts';
import { formatDateTime } from '../utils/dateUtils.ts';
import { useDateTimePrefs } from '../stores/dateFormatStore.ts';
import { Button } from './ui/Button.tsx';

function formatTime(iso: string | null): string {
  if (!iso) return '';
  const date = new Date(iso);
  return formatDateTime(date); // '' for an invalid date
}

/**
 * The signed-in account: how you signed in, the sync state (with the choices when this device and the account differ),
 * Sync now, Sign out and a different account. Shown in Settings > Account and in the account dialog, so both behave the same.
 * `onSignOut` lets the dialog close itself after signing out; `onSwitch` starts the "different account" question.
 */
export function AccountPanel({ onSwitch, onSignOut }: { onSwitch: () => void; onSignOut?: () => void }) {
  useDateTimePrefs(); // dates below follow the chosen style
  const phase = useSyncStore((s) => s.phase);
  const email = useSyncStore((s) => s.email);
  const identity = useSyncStore((s) => s.identity);
  const message = useSyncStore((s) => s.message);
  const authBusy = useSyncStore((s) => s.authBusy);
  const lastSyncedAt = useSyncStore((s) => s.lastSyncedAt);
  const cloudUpdatedAt = useSyncStore((s) => s.cloudUpdatedAt);
  const [confirmAll, setConfirmAll] = useState(false);
  const [signOutBusy, setSignOutBusy] = useState(false);
  const [signOutError, setSignOutError] = useState<string | null>(null);
  const allLinkRef = useRef<HTMLButtonElement>(null);
  // Cancel, and give focus back to the link that opened the question (it was replaced by the question)
  const cancelAll = () => {
    setConfirmAll(false);
    requestAnimationFrame(() => allLinkRef.current?.focus());
  };
  // Escape closes the question first, the dialog only on the next press
  useEscapeKey(confirmAll, cancelAll);
  const store = useSyncStore.getState();
  const signOut = async (scope: 'local' | 'global') => {
    if (signOutBusy) return;
    setSignOutBusy(true);
    setSignOutError(null);
    const message = await useSyncStore.getState().signOut(scope);
    setSignOutBusy(false);
    if (message) { setSignOutError(message); return; }
    setConfirmAll(false);
    onSignOut?.();
  };
  const name = identity?.label ?? email ?? 'Account';
  const how = identity?.method === 'github' ? 'Signed in with GitHub' : 'Signed in with email';
  const showEmail = !!email && email !== name;
  return (
    <div className="space-y-4">
      {/* Who: the first thing, and enough to tell two accounts apart (name, how, and the email when the name is not it) */}
      <div className="flex items-center gap-3">
        <span className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-full bg-accent/10 text-base font-semibold text-accent" aria-hidden="true">
          {name.charAt(0).toUpperCase()}
        </span>
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold text-ink">{name}</p>
          <p className="truncate text-xs text-muted">{how}{showEmail ? ` · ${email}` : ''}</p>
        </div>
      </div>
      {identity?.alsoLinked && (
        <p className="text-xs text-muted">
          This one account can be entered with email and with GitHub, because both use the same email address. Its profiles and backups are the same either way.
        </p>
      )}

      {/* What matters now: the sync state, with its one action */}
      {phase === 'conflict' ? (
        <div role="alert" className="rounded-lg border border-important/50 bg-canvas p-3 text-sm text-ink">
          <p className="flex items-start gap-2 font-medium">
            <TriangleAlert size={16} className="mt-0.5 flex-shrink-0 text-important" aria-hidden="true" />
            This device and your account have different data.
          </p>
          <p className="mt-1 text-muted">
            {cloudUpdatedAt ? `The account copy was saved ${formatTime(cloudUpdatedAt)}. ` : ''}
            Nothing is merged. Choose which copy to keep; the other one is replaced. If you keep the account copy, this device&apos;s
            earlier data is kept for undo under Settings &gt; Data.
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button size="sm" onClick={() => { void store.resolveConflict('cloud'); }}>Keep the account copy</Button>
            <Button size="sm" variant="secondary" onClick={() => { void store.resolveConflict('device'); }}>Keep this device&apos;s data</Button>
          </div>
        </div>
      ) : phase === 'needs-plan' ? (
        <div role="status" className="rounded-lg border border-line bg-canvas p-3 text-sm text-ink">
          <p className="font-medium">Syncing needs a monthly plan.</p>
          <p className="mt-1 text-muted">
            Your account has no current plan, so nothing is synced. Your tasks stay on this device and keep working.
            {message ? ` ${message}` : ''}
          </p>
          <div className="mt-3">
            <Button size="sm" variant="secondary" disabled={authBusy} onClick={() => { void store.recheckPlan(); }}>Check again</Button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="min-w-0 text-sm text-muted" role="status">
            {phase === 'syncing' && 'Syncing…'}
            {phase === 'idle' && (lastSyncedAt ? `Up to date. Last synced ${formatTime(lastSyncedAt)}.` : 'Up to date.')}
            {phase === 'error' && `Not synced: ${message ?? 'something went wrong.'} Your data is safe on this device.`}
            {phase === 'unknown' && `${message ?? 'The last upload could not be confirmed.'}`}
          </p>
          <Button size="sm" variant="secondary" disabled={phase === 'syncing'} onClick={() => { void store.syncNow(); }}>
            Sync now
          </Button>
        </div>
      )}

      {/* Leaving: the everyday one first and plain, the rarer ones set apart below */}
      <div className="space-y-2">
        <Button size="sm" variant="secondary" disabled={signOutBusy} onClick={() => { void signOut('local'); }}>Sign out</Button>
        <p className="text-xs text-muted">Signing out keeps the data on this device and leaves your other devices signed in.</p>
        {signOutError && <p role="alert" className="text-sm text-overdue">{signOutError}</p>}
      </div>

      <div className="space-y-2 border-t border-line pt-3">
        <button type="button" className="block text-sm text-accent underline" onClick={onSwitch}>Use a different account</button>
        {confirmAll ? (
          <div role="alertdialog" aria-label="Sign out of all devices?" className="rounded-lg border border-line p-3 text-sm">
            <p className="font-medium text-ink">Sign out of all devices?</p>
            <p className="mt-1 text-muted">Every device signed in to this account, including this one, is signed out and must sign in again. Tasks on each device and in your account are kept.</p>
            <div className="mt-3 flex flex-wrap gap-2">
              <Button size="sm" variant="destructive" disabled={signOutBusy} onClick={() => { void signOut('global'); }}>{signOutBusy ? 'Signing out…' : 'Sign out everywhere'}</Button>
              {/* Cancel takes focus when the question opens: the safe answer is the one under the keyboard */}
              <Button size="sm" variant="secondary" autoFocus disabled={signOutBusy} onClick={cancelAll}>Cancel</Button>
            </div>
          </div>
        ) : (
          <button ref={allLinkRef} type="button" className="block text-sm text-accent underline" onClick={() => { setSignOutError(null); setConfirmAll(true); }}>Sign out of all devices…</button>
        )}
      </div>
    </div>
  );
}
