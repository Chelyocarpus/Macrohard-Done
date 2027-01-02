import { useRef, useState, type ReactNode } from 'react';
import { TriangleAlert } from 'lucide-react';
import { useAccountPlan } from '../hooks/useAccountPlan.ts';
import { useEscapeKey } from '../hooks/useEscapeKey.ts';
import { useActiveProfile } from '../stores/profileStore.ts';
import { useSyncStore } from '../stores/syncStore.ts';
import { formatDateTime, formatFullDate } from '../utils/dateUtils.ts';
import { isPlanRequired } from '../sync/supabaseRemote.ts';
import type { Amount } from '../sync/syncEngine.ts';
import { openPlans } from '../utils/openPlans.ts';
import { useDateTimePrefs } from '../stores/dateFormatStore.ts';
import { Button } from './ui/Button.tsx';

function formatTime(iso: string | null): string {
  if (!iso) return '';
  const date = new Date(iso);
  return formatDateTime(date); // '' for an invalid date
}

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;
const amountText = ({ tasks, lists }: Amount) => `${count(tasks, 'task')}, ${count(lists, 'list')}`;

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="space-y-2 border-t border-line pt-3">
      <h3 className="text-xs font-medium text-muted">{title}</h3>
      {children}
    </section>
  );
}

/** Which plan the account has, until when, and what happens then */
function PlanSection() {
  const { text, retry } = useAccountPlan();
  return (
    <Section title="Plan">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0 text-sm" aria-live="polite">
          <p className="font-semibold text-ink">{text.title}</p>
          <p className={text.endsSoon ? 'flex items-start gap-1.5 font-medium text-ink' : 'text-muted'}>
            {text.endsSoon && <TriangleAlert size={16} className="mt-0.5 flex-shrink-0 text-important" aria-hidden="true" />}
            {text.line}
          </p>
        </div>
        {retry && <Button size="sm" variant="secondary" onClick={retry}>Try again</Button>}
      </div>
      {text.more && <p className="text-xs text-muted">{text.more}</p>}
      {isPlanRequired && <button type="button" className="block text-sm text-accent underline" onClick={openPlans}>See all plans</button>}
    </Section>
  );
}

/**
 * The signed-in account: who you are, the plan and when it ends, the sync state (with the choices when this device and the
 * account differ), what syncs, Sign out and a different account. Shown in the account dialog.
 * `onSignOut` lets the dialog close itself after signing out; `onSwitch` starts the "different account" question.
 * `firstLook` is what a new account sees once: an introduction and a button that closes it instead of the ways out of the account.
 */
export function AccountPanel({ onSwitch, onSignOut, firstLook }: { onSwitch: () => void; onSignOut?: () => void; firstLook?: { onDone: () => void } }) {
  useDateTimePrefs(); // dates below follow the chosen style
  const phase = useSyncStore((s) => s.phase);
  const email = useSyncStore((s) => s.email);
  const identity = useSyncStore((s) => s.identity);
  const message = useSyncStore((s) => s.message);
  const authBusy = useSyncStore((s) => s.authBusy);
  const lastSyncedAt = useSyncStore((s) => s.lastSyncedAt);
  const amounts = useSyncStore((s) => s.amounts);
  const profile = useActiveProfile();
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
  const created = identity?.createdAt ? formatFullDate(new Date(identity.createdAt)) : ''; // '' for an invalid date
  return (
    <div className="space-y-4">
      {firstLook && (
        <p className="text-sm text-muted">
          With an account, your tasks can follow you to your other devices. Sign in there with this account to get them. You find this page again under your name in the sidebar.
        </p>
      )}
      {/* Who: the first thing, and enough to tell two accounts apart (name, how, and the email when the name is not it) */}
      <div className="flex items-center gap-3">
        <span className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-full bg-accent/10 text-base font-semibold text-accent" aria-hidden="true">
          {name.charAt(0).toUpperCase()}
        </span>
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold text-ink">{name}</p>
          <p className="truncate text-xs text-muted">{how}{showEmail ? ` · ${email}` : ''}</p>
          {created && <p className="truncate text-xs text-muted">Account created {created}</p>}
        </div>
      </div>
      {identity?.alsoLinked && (
        <p className="text-xs text-muted">
          This one account can be entered with email and with GitHub, because both use the same email address. Its profiles and backups are the same either way.
        </p>
      )}

      <PlanSection />

      {/* What matters now: the sync state, with its one action */}
      <Section title="Sync">
        {phase === 'conflict' ? (
          <div role="alert" className="rounded-lg border border-important/50 bg-canvas p-3 text-sm text-ink">
            <p className="flex items-start gap-2 font-medium">
              <TriangleAlert size={16} className="mt-0.5 flex-shrink-0 text-important" aria-hidden="true" />
              This device and your account both have tasks or lists.
            </p>
            <p className="mt-1 text-muted">
              {amounts && `This device: ${amountText(amounts.device)}. Your account: ${amountText(amounts.account)}. `}
              Combining keeps everything from both. If you keep only one, the other is deleted. What this device has now can be
              brought back under Settings &gt; Data.
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <Button size="sm" onClick={() => { void store.resolveConflict('combine'); }}>Combine both</Button>
              <Button size="sm" variant="secondary" onClick={() => { void store.resolveConflict('cloud'); }}>Keep only the account&apos;s</Button>
              <Button size="sm" variant="secondary" onClick={() => { void store.resolveConflict('device'); }}>Keep only this device&apos;s</Button>
            </div>
          </div>
        ) : phase === 'deleted' ? (
          <div role="alert" className="rounded-lg border border-important/50 bg-canvas p-3 text-sm text-ink">
            <p className="flex items-start gap-2 font-medium">
              <TriangleAlert size={16} className="mt-0.5 flex-shrink-0 text-important" aria-hidden="true" />
              The profile “{profile.name}” was deleted on another device.
            </p>
            <p className="mt-1 text-muted">
              Your account no longer has it, but this device does. Keep it to put it back into your account with everything this device
              has. Or delete it here too, which cannot be undone.
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <Button size="sm" onClick={() => { void store.keepDeletedProfile(); }}>Keep it</Button>
              <Button size="sm" variant="destructive" onClick={store.deleteProfileHere}>Delete here too</Button>
            </div>
            {message && <p className="mt-2 text-overdue">{message}</p>}
          </div>
        ) : phase === 'needs-plan' ? (
          <div role="status" className="rounded-lg border border-line bg-canvas p-3 text-sm text-ink">
            <p className="font-medium">Syncing needs a plan.</p>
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
        <p className="text-xs text-muted">
          What syncs: the lists, groups, tasks and tags of the profile you are in. Other profiles sync when you open them. The theme and other settings stay on this device.
        </p>
      </Section>

      {firstLook ? (
        <Button className="w-full" onClick={firstLook.onDone}>Got it</Button>
      ) : (
        <>
          {/* Leaving: the everyday one first and plain, the rarer ones set apart below */}
          <div className="space-y-2 border-t border-line pt-3">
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
        </>
      )}
    </div>
  );
}
