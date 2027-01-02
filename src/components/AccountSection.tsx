import { useState, type FormEvent } from 'react';
import { useUiStore } from '../stores/uiStore.ts';
import { useAccountPlan } from '../hooks/useAccountPlan.ts';
import { useSyncStore } from '../stores/syncStore.ts';
import { Button } from './ui/Button.tsx';
import { Input } from './ui/Input.tsx';
import { openPlans } from '../utils/openPlans.ts';
import { canChooseSyncServer, isPlanRequired, syncServerSource, syncServerUrl } from '../sync/supabaseRemote.ts';

const PlansLink = () => <button type="button" className="text-sm text-accent underline" onClick={openPlans}>See all plans</button>;

/** Settings > Account: sign in to keep your tasks in sync across devices (needs the cloud set up, see README). */
export function AccountSection() {
  const phase = useSyncStore((s) => s.phase);
  const signedIn = useSyncStore((s) => s.identity !== null);

  if (phase === 'off') {
    if (canChooseSyncServer) return <ServerForm />;
    return (
      <p className="text-sm text-muted">
        Syncing between devices is not available in this app. Your tasks are saved on this device only.
      </p>
    );
  }

  if (!signedIn) {
    return (
      <div className="space-y-3">
        <p className="text-sm text-muted">
          Signed out. Your tasks are saved on this device only. Sign in to keep them in sync on all your devices; the app works fully without an account.
        </p>
        <div className="flex flex-wrap items-center gap-4">
          <Button onClick={() => useUiStore.getState().setSignInOpen(true)}>Sign in</Button>
          {isPlanRequired && <PlansLink />}
        </div>
        {syncServerSource === 'device' && <ServerNote />}
      </div>
    );
  }

  return <AccountSummary />;
}

/** Signed in: who and how, one line each for sync and the plan, and the way to the account dialog, where everything is done (no second copy of it here) */
function AccountSummary() {
  const phase = useSyncStore((s) => s.phase);
  const email = useSyncStore((s) => s.email);
  const identity = useSyncStore((s) => s.identity);
  const { text: plan } = useAccountPlan();
  const needsChoice = phase === 'conflict' || phase === 'deleted';
  const status = phase === 'conflict'
    ? 'This device and your account both have tasks or lists. Open your account to choose what to keep.'
    : phase === 'deleted' ? 'This profile was deleted on another device. Open your account to choose whether to keep it.'
    : phase === 'needs-plan' ? 'Syncing needs a plan. Open your account for details.'
    : phase === 'syncing' ? 'Syncing…'
    : phase === 'error' ? 'Not synced. Your data is safe on this device.'
    : phase === 'unknown' ? 'The last upload could not be confirmed.'
    : 'Up to date.';
  return (
    <div className="space-y-3">
      <p className="text-sm text-ink">
        {identity?.method === 'github' ? 'Signed in with GitHub as ' : 'Signed in with email as '}
        <strong>{identity?.label ?? email}</strong>
      </p>
      <p className={needsChoice || phase === 'error' ? 'text-sm text-overdue' : 'text-sm text-muted'} role={needsChoice ? 'alert' : 'status'}>{status}</p>
      <p className="text-sm text-muted"><span className="font-medium text-ink">{plan.title}.</span> {plan.line}</p>
      <div className="flex flex-wrap items-center gap-4">
        <Button size="sm" variant="secondary" onClick={() => useUiStore.getState().setSignInOpen(true)}>
          {needsChoice ? 'Choose what to keep' : 'Manage account'}
        </Button>
        {isPlanRequired && <PlansLink />}
      </div>
    </div>
  );
}

/** Settings > Account when no sync server is set up yet: enter your own Supabase project (see README, "Cloud sync"). */
function ServerForm() {
  const authBusy = useSyncStore((s) => s.authBusy);
  const [url, setUrl] = useState('');
  const [key, setKey] = useState('');
  const [error, setError] = useState<string | null>(null);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (authBusy) return;
    setError(await useSyncStore.getState().chooseServer(url, key)); // on success the page reloads
  };
  return (
    <form onSubmit={(event) => { void submit(event); }} className="max-w-sm space-y-3">
      <p className="text-sm text-muted">
        Your tasks are saved on this device only. To sync them between devices, enter your own Supabase project. Setup steps are in the README under &quot;Cloud sync&quot;.
      </p>
      <Input label="Project address" type="url" placeholder="https://abc.supabase.co" autoComplete="off" required value={url} onChange={(e) => setUrl(e.target.value)} />
      <Input label="Public anon key" type="text" autoComplete="off" spellCheck={false} required value={key} onChange={(e) => setKey(e.target.value)} />
      {error && <p role="alert" className="text-sm text-overdue">{error}</p>}
      <Button type="submit" disabled={authBusy}>{authBusy ? 'Checking…' : 'Connect'}</Button>
      <p className="text-xs text-muted">Use the public &quot;anon&quot; key, never the secret &quot;service_role&quot; key. Both values stay on this device.</p>
    </form>
  );
}

/** Which server a device-chosen setup uses, with a way to remove it (only offered while signed out) */
function ServerNote() {
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="space-y-1 text-xs text-muted">
      <p>Server: {syncServerUrl}</p>
      <button type="button" className="text-accent underline" onClick={() => { void useSyncStore.getState().forgetServer().then(setError); }}>
        Use a different server
      </button>
      {error && <p role="alert" className="text-overdue">{error}</p>}
    </div>
  );
}
