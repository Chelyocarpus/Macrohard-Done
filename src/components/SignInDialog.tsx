import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Eye, EyeOff, X } from 'lucide-react';
import { useSyncStore, CHECK_EMAIL_MESSAGE } from '../stores/syncStore.ts';
import { useUiStore } from '../stores/uiStore.ts';
import { useEscapeKey } from '../hooks/useEscapeKey.ts';
import { useFocusTrap } from '../hooks/useFocusTrap.ts';
import { isGitHubLoginEnabled, isPlanRequired } from '../sync/supabaseRemote.ts';
import { PASSWORD_MIN_LENGTH, passwordStrength } from '../sync/authFlow.ts';
import { openPlans } from '../utils/openPlans.ts';
import { hasFreeMonth } from '../sync/planOffer.ts';
import { cn } from '../utils/cn.ts';
import { Button } from './ui/Button.tsx';
import { Input } from './ui/Input.tsx';
import { AccountPanel } from './AccountPanel.tsx';
import { GitHubMark } from './ui/GitHubMark.tsx';

const STRENGTH_BAR = ['bg-line', 'bg-overdue', 'bg-important', 'bg-accent', 'bg-accent'] as const;

function PasswordField({ value, onChange, mode, describedBy }: { value: string; onChange: (value: string) => void; mode: 'sign-in' | 'sign-up'; describedBy?: string }) {
  const [shown, setShown] = useState(false);
  return (
    <div className="relative">
      <Input
        label="Password"
        type={shown ? 'text' : 'password'}
        autoComplete={mode === 'sign-in' ? 'current-password' : 'new-password'}
        required
        value={value}
        aria-describedby={describedBy}
        className="pr-11"
        onChange={(event) => onChange(event.target.value)}
      />
      {/* Sits over the right end of the field (the field is the last child of Input's wrapper, 40px tall) */}
      <button
        type="button"
        onClick={() => setShown(!shown)}
        aria-label="Show password"
        aria-pressed={shown}
        className="absolute bottom-0 right-0 flex h-10 w-10 items-center justify-center rounded-md text-muted hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
      >
        {shown ? <EyeOff size={18} aria-hidden="true" /> : <Eye size={18} aria-hidden="true" />}
      </button>
    </div>
  );
}

function StrengthHint({ password, id }: { password: string; id: string }) {
  const strength = passwordStrength(password);
  if (!strength.label) return <p id={id} className="sr-only">Use at least {PASSWORD_MIN_LENGTH} characters.</p>;
  return (
    <div id={id} className="space-y-1">
      <div className="flex gap-1" aria-hidden="true">
        {[1, 2, 3, 4].map((step) => (
          <span key={step} className={cn('h-1 flex-1 rounded-full', step <= strength.level ? STRENGTH_BAR[strength.level] : 'bg-field')} />
        ))}
      </div>
      <p className="text-xs text-muted"><span className="font-medium text-ink">{strength.label}.</span> {strength.hint}</p>
    </div>
  );
}

/** Shown instead of the form while someone is signed in: a different account is a different set of cloud data */
function SwitchAccount({ onBack }: { onBack: () => void }) {
  const identity = useSyncStore((s) => s.identity);
  const email = useSyncStore((s) => s.email);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const who = identity ? `${identity.method === 'github' ? 'GitHub' : 'email'} (${identity.label})` : email ?? 'your account';
  return (
    <div className="space-y-4">
      <p className="text-sm text-ink">You are signed in with {who}.</p>
      <div className="rounded-lg border border-line p-3 text-sm text-muted">
        <p>Signing in another way means a <strong className="text-ink">different account</strong>, so first this device signs out of this one.</p>
        <ul className="mt-2 list-disc space-y-1 pl-5">
          <li>Your tasks stay on this device.</li>
          <li>The cloud data of {identity?.label ?? 'this account'} is not touched or deleted.</li>
          <li>If the other way in is a different account, it has its own profiles and backups.</li>
        </ul>
      </div>
      {error && <p role="alert" className="text-sm text-overdue">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <Button
          disabled={busy}
          onClick={() => { setBusy(true); setError(null); void useSyncStore.getState().signOut().then(setError).finally(() => setBusy(false)); }}
        >
          {busy ? 'Signing out…' : 'Sign out and continue'}
        </Button>
        <Button variant="secondary" onClick={onBack}>Stay signed in</Button>
      </div>
    </div>
  );
}

/** What signing in does, then what else to know, in plain words. The GitHub note appears only when the GitHub button does. */
function WhatItDoes() {
  return (
    <section aria-labelledby="signin-info-title" className="space-y-3 rounded-lg bg-hover p-3 text-sm">
      <div>
        <h3 id="signin-info-title" className="font-medium text-ink">What signing in does</h3>
        <ul className="mt-1.5 list-disc space-y-1 pl-5 text-muted">
          <li>Your tasks upload to your account, one profile at a time.</li>
          <li>Any other device you sign in on gets them, and changes follow you between devices.</li>
          <li>If this device and your account already hold different data, you choose which copy to keep. Nothing is merged.</li>
        </ul>
      </div>
      <div>
        <h3 id="signin-know-title" className="font-medium text-ink">Good to know</h3>
        <ul className="mt-1.5 list-disc space-y-1 pl-5 text-muted">
          <li>The app works fully without an account.</li>
          {isPlanRequired && (
            <li>
              Syncing needs a monthly plan.{hasFreeMonth ? ' New accounts start with a free month.' : ''} Everything else is free.{' '}
              <button type="button" className="text-accent underline" onClick={openPlans}>See all plans</button>
            </li>
          )}
          <li>Signing out keeps your data on this device.</li>
          {isGitHubLoginEnabled && (
            <li>
              Email and GitHub sign-ins are usually separate accounts with separate backups. If both use the same email address,
              the sign-in service may treat them as one account, and then you see the same profiles and backups either way.
            </li>
          )}
        </ul>
      </div>
    </section>
  );
}


/**
 * The sign-in dialog: email and password (sign in or create an account) and, when the build turns it on, "Continue with GitHub".
 * The one place for the account. Opened from Settings > Account, the sidebar and the Welcome card (`uiStore.signInOpen`).
 * Signed out it is the sign-in form; signed in it shows the account (sync, conflict choices, sign out, a different account).
 * It closes by itself when someone signs in, except for a new account: that one gets its first look here (`showFirstLook` in
 * syncStore.ts).
 */
export function SignInDialog() {
  const open = useUiStore((s) => s.signInOpen);
  const phase = useSyncStore((s) => s.phase);
  // Signed in means an account is known, not just "the sync is not signed out": a failed start (the sign-in service could not
  // load) leaves phase 'error' with no account, and that person needs the form, not account controls
  const signedIn = useSyncStore((s) => s.identity !== null);
  const authBusy = useSyncStore((s) => s.authBusy);
  const authNotice = useSyncStore((s) => s.authNotice);
  const view = useUiStore((s) => s.signInView);
  const boxRef = useRef<HTMLDivElement>(null);
  const wasSignedOut = useRef(false);

  const [mode, setMode] = useState<'sign-in' | 'sign-up'>('sign-in');
  const [address, setAddress] = useState('');
  const [password, setPassword] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const close = () => useUiStore.getState().setSignInOpen(false);
  const visible = open && phase !== 'off';

  useEscapeKey(visible, close, { back: true });
  useFocusTrap(boxRef, visible);

  // Closes on success: the dialog was showing the form (signed out) and the person is now signed in. A dialog opened while
  // signed in (to switch account) stays until the person signs out and in again, or closes it.
  useEffect(() => {
    if (!open) { wasSignedOut.current = false; return; }
    if (!signedIn && phase !== 'off') wasSignedOut.current = true;
    else if (phase === 'off' || (wasSignedOut.current && phase !== 'needs-plan' && view !== 'welcome')) close(); // no plan: stay open, the account view says so
  }, [open, phase, signedIn, view]);

  // Every opening starts clean (the typed password is never kept)
  useEffect(() => {
    if (open) return;
    setPassword('');
    setProblem(null);
    setNotice(null);
    useSyncStore.getState().clearAuthNotice();
  }, [open]);

  // The form always starts as "Sign in": also after an account was made here, and when signing out leads back to the form
  useEffect(() => {
    if (!open || signedIn) setMode('sign-in');
  }, [open, signedIn]);

  // Switching between the account, the question and the form replaces the pressed button: focus goes to the new heading
  const viewKey = `${signedIn ? 'in' : 'out'}-${view}-${mode}`;
  const lastViewKey = useRef(viewKey);
  useEffect(() => {
    if (!visible || lastViewKey.current === viewKey) { lastViewKey.current = viewKey; return; }
    lastViewKey.current = viewKey;
    boxRef.current?.querySelector<HTMLElement>('[data-view-heading]')?.focus();
  }, [visible, viewKey]);

  if (!visible) return null;

  const signedOut = !signedIn;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (authBusy) return;
    if (password.length < PASSWORD_MIN_LENGTH) {
      setNotice(null);
      setProblem(`Use a password with at least ${PASSWORD_MIN_LENGTH} characters.`);
      return;
    }
    useSyncStore.getState().clearAuthNotice();
    const store = useSyncStore.getState();
    const result = await (mode === 'sign-in' ? store.signIn(address.trim(), password) : store.signUp(address.trim(), password));
    if (result === CHECK_EMAIL_MESSAGE) { setProblem(null); setNotice(result); setPassword(''); return; }
    setNotice(null);
    setProblem(result);
    if (!result) setPassword('');
  };

  const github = async () => {
    if (authBusy) return; // a second click while the first is starting: nothing to say
    setProblem(null);
    setNotice(null);
    const message = await useSyncStore.getState().signInWithGitHub();
    if (message) setProblem(message);
  };

  const error = problem ?? authNotice;
  const strengthId = 'signin-password-hint';

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40 p-0 sm:p-4"
      onMouseDown={(event) => { if (event.target === event.currentTarget) close(); }}
    >
      <div
        ref={boxRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="signin-title"
        className="flex h-full w-full max-w-md flex-col overflow-hidden bg-canvas pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] shadow-xl sm:h-auto sm:max-h-[90vh] sm:rounded-xl sm:border sm:border-line sm:pt-0 sm:pb-0"
      >
        <div className="flex items-center justify-between border-b border-line px-5 py-4">
          <h2 id="signin-title" tabIndex={-1} data-view-heading className="text-xl font-semibold text-ink focus:outline-none">
            {!signedOut ? (view === 'switch' ? 'Use a different account' : view === 'welcome' ? 'Your account is ready' : 'Account') : mode === 'sign-in' ? 'Sign in' : 'Create an account'}
          </h2>
          <button
            type="button"
            onClick={close}
            aria-label="Close sign in"
            className="rounded-md p-1.5 text-muted hover:bg-hover hover:text-ink [@media(pointer:coarse)]:p-3"
          >
            <X size={18} aria-hidden="true" />
          </button>
        </div>

        <div className="space-y-4 overflow-y-auto px-5 py-4">
          {!signedOut ? (
            view === 'switch' ? (
              <SwitchAccount onBack={() => useUiStore.getState().setSignInOpen(true, 'account')} />
            ) : (
              <AccountPanel
                onSwitch={() => useUiStore.getState().setSignInOpen(true, 'switch')}
                onSignOut={close}
                firstLook={view === 'welcome' ? { onDone: close } : undefined}
              />
            )
          ) : (
            <>
              <p className="text-sm text-muted">Keep your tasks in sync on all your devices. You can use the app without an account.</p>

              {isGitHubLoginEnabled && (
                <>
                  <Button variant="secondary" size="lg" className="w-full gap-2" disabled={authBusy} onClick={() => { void github(); }}>
                    <GitHubMark />
                    {authBusy ? 'Opening GitHub…' : 'Continue with GitHub'}
                  </Button>
                  <div className="flex items-center gap-3 text-xs text-muted" aria-hidden="true">
                    <span className="h-px flex-1 bg-line" />or use email<span className="h-px flex-1 bg-line" />
                  </div>
                </>
              )}

              <form onSubmit={(event) => { void submit(event); }} className="space-y-3">
                <Input label="Email" type="email" autoComplete="email" required value={address} onChange={(event) => setAddress(event.target.value)} />
                <PasswordField value={password} onChange={setPassword} mode={mode} describedBy={mode === 'sign-up' ? strengthId : undefined} />
                {mode === 'sign-up' && <StrengthHint password={password} id={strengthId} />}
                {error && <p role="alert" className="text-sm text-overdue">{error}</p>}
                {notice && <p role="status" className="text-sm text-ink">{notice}</p>}
                <div className="flex flex-wrap items-center gap-3">
                  <Button type="submit" disabled={authBusy}>{mode === 'sign-in' ? 'Sign in' : 'Create account'}</Button>
                  <button
                    type="button"
                    className="text-sm text-accent underline"
                    onClick={() => { setMode(mode === 'sign-in' ? 'sign-up' : 'sign-in'); setProblem(null); setNotice(null); useSyncStore.getState().clearAuthNotice(); }}
                  >
                    {mode === 'sign-in' ? 'Create an account instead' : 'I already have an account'}
                  </button>
                </div>
              </form>

              <WhatItDoes />
            </>
          )}
        </div>
      </div>
    </div>
  );
}
