import { create } from 'zustand';
import type { Session } from '@supabase/supabase-js';
import { useTaskStore } from './taskStore.ts';
import { useUiStore } from './uiStore.ts';
import { ACTIVE_PROFILE_ID, generateId, hasKeptCopy } from '../utils/storage.ts';
import { alone } from '../sync/alone.ts';
import { createSyncEngine, type Amount, type ConflictChoice, type SyncEngine, type SyncOutcome, type SyncPoint } from '../sync/syncEngine.ts';
import { loadSyncRecord, saveSyncRecord, tidySyncRecords } from '../sync/syncRecords.ts';
import { syncToken } from '../sync/syncToken.ts';
import { withTimeout } from '../sync/withTimeout.ts';
import { checkPlan, type PlanDeps, type PlanStatus } from '../sync/syncPlan.ts';
import { createStartGate } from '../sync/startGate.ts';
import { createCloudProfiles, createRemoteProfile, getSupabase, isGitHubLoginEnabled, isPlanRequired, isSyncConfigured, syncServerUrl, type CloudProfiles } from '../sync/supabaseRemote.ts';
import { describeAccount, isNewAccount, readAuthReturn, returnAddress, type AccountIdentity } from '../sync/authFlow.ts';
import { createGitHubStarter, settleAuthReturn } from '../sync/githubSignIn.ts';
import { createSignOutRunner, shouldExplainSignOut, type SignOutScope } from '../sync/signOut.ts';
import { profileLimit } from '../sync/planOffer.ts';
import { takeFirstLook } from '../sync/firstLook.ts';
import { clearReturnPlace, saveReturnPlace, takeReturnPlace } from '../sync/returnPlace.ts';
import { getActiveProfile, setProfileHooks, useProfileStore } from './profileStore.ts';
import { useToastStore } from './toastStore.ts';
import { leavePush, pushAfterSync, retryPush, setPushClient } from './pushStore.ts';
import { planLabelSync } from '../utils/profiles.ts';
import { isAdopting, runAsAdopted } from '../utils/windowSync.ts';
import { browserStorage } from '../utils/lastSeenVersion.ts';
import { isModalOpen } from '../hooks/useModalOpen.ts';
import { SERVER_CONFIG_KEY, checkServer, clearServerConfig, saveServerConfig, validateServerInput } from '../sync/serverConfig.ts';

/** Wait this long after the last edit before uploading, so typing a title is one upload, not many */
const UPLOAD_DELAY_MS = 3_000;
/** Coming back to the tab or regaining the connection checks the cloud, but at most this often */
const MIN_CHECK_INTERVAL_MS = 15_000;
/** Leaving a profile waits at most this long for its last changes to upload, then switches anyway */
const SWITCH_FLUSH_TIMEOUT_MS = 4_000;
/** After this many failed automatic attempts in a row, stop trying until something changes: an edit, the connection, the person coming back or pressing "Sync now" */
const MAX_AUTO_FAILURES = 5;
const RETRY_DELAY_MS = 30_000;

/** What signUp reports when the account exists but must be confirmed by email first (a notice, not an error) */
export const CHECK_EMAIL_MESSAGE = 'Account created. Check your email for a link to confirm it, then sign in.';

/** `conflict` and `deleted` wait for the person's answer: which data to keep, or what to do with a profile that was deleted on another device.
 * `needs-plan`: signed in, but the account has no current sync plan (only where a plan is required); nothing syncs */
export type SyncPhase = 'off' | 'signed-out' | 'needs-plan' | 'idle' | 'syncing' | 'conflict' | 'deleted' | 'error' | 'unknown';

interface SyncStore {
  phase: SyncPhase;
  email: string | null;
  /** How the person signed in (email or GitHub) and under which name; null when signed out */
  identity: AccountIdentity | null;
  /** Not known yet who is signed in or, for a sign-in, whether there is a plan. The phase still says 'signed-out' then. */
  checking: boolean;
  /** A plain-language problem from a sign-in that came back to this page (shown in the sign-in dialog), or null */
  authNotice: string | null;
  /** A plain-language line for the Account section */
  message: string | null;
  lastSyncedAt: string | null;
  /** In phase `conflict`: how much each side holds */
  amounts: { account: Amount; device: Amount } | null;
  authBusy: boolean;
  init: () => void;
  signIn: (email: string, password: string) => Promise<string | null>;
  signUp: (email: string, password: string) => Promise<string | null>;
  /** Starts GitHub sign-in. The page moves to GitHub; resolves with a message only when it did not. */
  signInWithGitHub: () => Promise<string | null>;
  clearAuthNotice: () => void;
  /** Signs out of this device (default) or of every device. Resolves with a message only when it did not sign out. */
  signOut: (scope?: SignOutScope) => Promise<string | null>;
  syncNow: () => Promise<void>;
  resolveConflict: (choice: ConflictChoice) => Promise<void>;
  /** In phase `deleted`: puts the profile back into the account with this device's data */
  keepDeletedProfile: () => Promise<void>;
  /** In phase `deleted`: deletes the profile on this device too, and opens another one */
  deleteProfileHere: () => void;
  /** Looks for the sync plan again (after paying or being given one) and starts syncing if there is one now */
  recheckPlan: () => Promise<void>;
  /** Checks and saves the person's own Supabase server, then reloads. Resolves with a message only when it did not. */
  chooseServer: (url: string, anonKey: string) => Promise<string | null>;
  /** Forgets the server entered on this device and reloads. Resolves with a message only when it did not. */
  forgetServer: () => Promise<string | null>;
}

/** The phases in which nothing syncs until the person has answered */
const isWaiting = (phase: SyncPhase) => phase === 'conflict' || phase === 'deleted';

let engine: SyncEngine | null = null;
/** The id of the account that syncing was started for; null while signed out */
let account: string | null = null;
/** The account's list of profiles; set while signed in */
let cloudProfiles: CloudProfiles | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;
let failures = 0;
let lastRunAt = 0;
let started = false;
/** Lets one sign-in start the engine at a time, and stops a start that a sign-out has made out of date */
const startGate = createStartGate();

/** This tab's session storage, or null when the browser refuses it */
function tabStorage(): Storage | null {
  try { return window.sessionStorage; } catch { return null; }
}
/** The one GitHub sign-in start (see sync/githubSignIn.ts); sign-out and a page restored from history cancel it */
const githubStarter = createGitHubStarter({
  enabled: isGitHubLoginEnabled,
  online: () => navigator.onLine,
  href: () => window.location.href,
  serverUrl: syncServerUrl,
  getClient: getSupabase,
  isSignedOut: () => useSyncStore.getState().phase === 'signed-out',
  // Keep the page the person is on, so GitHub sends them back to it (the return address itself can't hold the `#/...` part)
  beforeNavigate: () => { saveReturnPlace(tabStorage(), window.location.hash, Date.now()); },
  navigate: (url) => window.location.assign(url),
});

export const useSyncStore = create<SyncStore>()((set, get) => {
  /** Stops syncing for an account the server says has no plan: no engine, no retries, the data stays on this device */
  const stopForPlan = () => {
    engine?.cancel();
    engine = null; // `cloudProfiles` stays: deleting a profile in the account works without a plan too
    if (timer) clearTimeout(timer);
    timer = null;
    failures = 0;
    setPushClient(null, 'no-plan');
    set({ phase: 'needs-plan', message: null, lastSyncedAt: null, amounts: null });
  };

  const apply = (outcome: SyncOutcome) => {
    const now = new Date().toISOString();
    /** Where the account stands when this device is level with it, or null while it has changes of its own */
    let point: SyncPoint | null = null;
    switch (outcome.kind) {
      case 'up-to-date':
      case 'pushed':
      case 'pulled':
        failures = 0;
        set({ phase: 'idle', message: null, lastSyncedAt: now, amounts: null });
        point = engine?.syncedPoint() ?? null;
        void pushAfterSync(point, () => schedule(UPLOAD_DELAY_MS));
        break;
      case 'conflict':
        set({ phase: 'conflict', message: null, amounts: { account: outcome.account, device: outcome.device } });
        break;
      case 'deleted':
        set({ phase: 'deleted', message: null, amounts: null });
        // Nothing here to decide about: a new device starts with an empty profile, which may be one the account deleted. Not when a
        // copy of earlier data is kept next to it (damaged, or from before an import): the person may still want that.
        if (outcome.empty && !hasKeptCopy()) useProfileStore.getState().removeActive();
        break;
      case 'no-plan':
        // The lookup at the start was unknown, or the plan ended meanwhile. A server with plans that this copy of the app was not
        // made for has no plan window to show.
        if (isPlanRequired) stopForPlan();
        else {
          failures = MAX_AUTO_FAILURES;
          set({ phase: 'error', message: 'This sync server asks for a plan, and your account has none.' });
        }
        break;
      case 'unknown':
        failures += 1;
        set({ phase: 'unknown', message: outcome.message });
        break;
      case 'error':
        failures += 1;
        set({ phase: 'error', message: outcome.message });
        break;
    }
    // A local change made while syncing, or a failure worth retrying (bounded), schedules the next attempt
    if (outcome.kind === 'error' || outcome.kind === 'unknown') {
      if (failures < MAX_AUTO_FAILURES) schedule(RETRY_DELAY_MS);
    } else if (get().phase === 'idle' && !point) { // with a point nothing is waiting
      schedule(UPLOAD_DELAY_MS);
    }
  };

  /**
   * Opens the account window once for a new account, so the person sees what it does, their plan and when that ends. Called
   * right before the account appears, because the sign-in form closes by itself when it sees an account and no first look.
   * Not over another dialog or an add link's question: then it waits for the next start.
   */
  const showFirstLook = (user: Session['user']) => {
    if (!isNewAccount(user)) return;
    const ui = useUiStore.getState();
    if (!ui.signInOpen && (isModalOpen() || ui.pendingAdd !== null)) return;
    if (takeFirstLook(browserStorage(), user.id)) ui.setSignInOpen(true, 'welcome');
  };

  /** Runs one sync now. Safe to call often: overlapping calls share one run (see createSyncEngine). */
  const runSync = async () => {
    if (!engine || isWaiting(get().phase)) return;
    lastRunAt = Date.now();
    set({ phase: 'syncing', message: null });
    const running = engine;
    const outcome = await running.sync();
    // Signed out (or signed in again) while it ran: this answer belongs to a session that no longer exists
    if (engine !== running) return;
    apply(outcome);
  };

  function schedule(delayMs: number) {
    if (!engine || failures >= MAX_AUTO_FAILURES) return;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => { timer = null; void runSync(); }, delayMs);
  }

  /**
   * Matches the names and colours of this device's profiles with the account's (see `planLabelSync`): profiles made on
   * another device appear here, and the newer rename wins. Data is not touched. A failure is not shown as a sync
   * error: the profile list is simply refreshed again at the next sync.
   *
   * Robustness / pitfalls guarded against: the directory captured at the start is used throughout, so a sign-out in
   * the middle can't make it talk to a different account; and it is checked again after every wait (`stillCurrent`), so a
   * slow answer from the OLD account, arriving after a sign-out and a new sign-in, is dropped before it renames or
   * recolours this device's shared profiles or pushes anything; a list that was cut off is reported, not silently short.
   */
  const reconcileProfiles = async () => {
    const directory = cloudProfiles;
    if (!directory) return;
    const stillCurrent = () => cloudProfiles === directory;
    try {
      const { profiles: cloud, complete } = await directory.list();
      if (!stillCurrent()) return;
      const plan = planLabelSync(useProfileStore.getState().profiles, cloud);
      useProfileStore.getState().applyLabelPlan(plan);
      if (!complete) { // said before the updates below, which can fail and end this
        useToastStore.getState().showWarning(
          'Some profiles may be missing here',
          'The app could not confirm that it read the whole list of profiles in your account. The ones in your account are still there.',
        );
      }
      for (const profile of plan.pushToCloud) {
        if (!stillCurrent()) return;
        await directory.updateLabel(profile.id, { name: profile.name, color: profile.color, updatedAt: profile.updatedAt });
      }
    } catch { /* retried at the next sync */ }
  };

  /** Before switching profile: upload this one's unsynced changes if that takes a moment, never longer than the limit */
  const flushBeforeSwitch = async () => {
    if (!engine || isWaiting(get().phase) || !engine.isDirty()) return;
    await Promise.race([runSync(), new Promise<void>((resolve) => setTimeout(resolve, SWITCH_FLUSH_TIMEOUT_MS))]);
  };

  /**
   * Starts syncing for a signed-in account.
   *
   * Robustness / pitfalls guarded against:
   * - Two sign-in events close together (the account sends INITIAL_SESSION and SIGNED_IN on page load): the gate is
   *   taken BEFORE the first wait, so only one engine is made, and a second call returns at once.
   * - Signing out while this is still waiting for the Supabase client: `end()` invalidates the gate, and this stops
   *   after the wait instead of creating an engine (and uploading) for a signed-out account.
   * - Another account taking the place of this one, without a sign-out that this tab heard: the listener in `init` compares it with
   *   `account` and ends this one first.
   * - A failed wait (client could not load): the gate is released in `finally`, so the next sign-in can start.
   * - Someone with a plan taken for signed out during the wait: `checking` is on until the account is shown, the start failed
   *   or `end()` ran, so nothing is refused or claimed on a guess.
   */
  const begin = async (session: Session) => {
    if (engine) return;
    const ticket = startGate.tryStart();
    if (ticket === null) return;
    account = session.user.id;
    if (!get().checking) set({ checking: true });
    let client: Awaited<ReturnType<typeof getSupabase>>;
    let plan: PlanStatus | null = null;
    try {
      client = await getSupabase();
      if (!startGate.isCurrent(ticket) || engine) return;
      // Asked while the gate is still held, so two sign-in events that overlap do not both look it up (one that comes after
      // this finished with no plan asks again: nothing was started, and it is a cheap read)
      if (isPlanRequired) {
        // The client is passed as the small shape checkPlan needs (matching Supabase's full client type to it is too deep for the compiler)
        plan = await checkPlan({ client: client as unknown as PlanDeps['client'], online: () => navigator.onLine });
        if (!startGate.isCurrent(ticket) || engine) return;
      }
    } catch (error) {
      if (startGate.isCurrent(ticket)) set({ checking: false });
      throw error;
    } finally {
      // From here `engine` itself blocks a second start (it is set in the same step below)
      startGate.done(ticket);
    }
    if (plan?.kind === 'none') {
      // Signed in, but no plan: nothing is synced or uploaded, the data stays on this device. ('unknown' goes on: the server decides.)
      signOutRunner.forgetOwn();
      showFirstLook(session.user);
      cloudProfiles = createCloudProfiles(client, session.user.id);
      setPushClient(null, 'no-plan');
      set({ phase: 'needs-plan', checking: false, email: session.user.email ?? null, identity: describeAccount(session.user), authNotice: null, message: null, authBusy: false });
      return;
    }
    const userId = session.user.id;
    cloudProfiles = createCloudProfiles(client, userId);
    engine = createSyncEngine(userId, {
      remote: createRemoteProfile(client, userId, ACTIVE_PROFILE_ID, () => {
        const { name, color, updatedAt } = getActiveProfile();
        return { name, color, updatedAt };
      }),
      records: { load: () => loadSyncRecord(ACTIVE_PROFILE_ID), save: (record) => saveSyncRecord(ACTIVE_PROFILE_ID, record) },
      token: syncToken,
      local: {
        current: () => useTaskStore.getState(),
        settle: () => useTaskStore.getState().settle(),
        replace: (data, { saveUndoCopy }) => {
          // A routine sync must not throw the person out of the list, search or task they are looking at just because another device
          // saved: the view is kept while what it shows still exists. Only after their own choice which data to keep (then there is
          // an undo copy) the app starts from a clean view. This device keeps its own theme, row height and sidebar: they are not synced.
          const keepView = !saveUndoCopy;
          const result = runAsAdopted(() => useTaskStore.getState().importBackup(data, { saveUndoCopy, keepView }));
          if (result.status !== 'failed') {
            const ui = useUiStore.getState();
            const state = useTaskStore.getState();
            const taskExists = (id: string | null | undefined) => !!id && state.tasks.some((task) => task.id === id);
            if (!keepView || !taskExists(ui.selectedTaskId)) ui.selectTask(null);
            if (!keepView || !taskExists(ui.openTask?.id)) ui.clearOpenTask();
            if (!keepView || !(ui.tagFilter && state.categories.some((category) => category.id === ui.tagFilter))) ui.setTagFilter(null);
          }
          return result;
        },
      },
      alone: (work) => alone(ACTIVE_PROFILE_ID, work),
      newStamp: generateId,
    });
    failures = 0;
    setPushClient(client as unknown as Parameters<typeof setPushClient>[0]); // the small shape it needs, as for checkPlan above
    signOutRunner.forgetOwn(); // a new session: a sign-out that ends it later is not the person's earlier one
    showFirstLook(session.user);
    // 'syncing', not 'idle': the screens show 'idle' as "Up to date", which is only true once the first sync has finished.
    // `runSync` below always ends it (a sync never throws, and every request has a time limit)
    set({ phase: 'syncing', checking: false, email: session.user.email ?? null, identity: describeAccount(session.user), authNotice: null, message: null, authBusy: false });
    // The account's profile names first, so this profile has the account's name before its data row is made
    // (the name is read when the row is written, not now)
    await reconcileProfiles();
    await runSync();
  };

  const end = () => {
    startGate.invalidate();
    engine?.cancel(); // a run still waiting for the cloud must not import or upload anything now
    engine = null;
    account = null;
    cloudProfiles = null;
    if (timer) clearTimeout(timer);
    timer = null;
    setPushClient(null); // this device must not get the reminders of an account that left
    githubStarter.cancel(); // a GitHub sign-in that is still starting must not move the page for a signed-out person
    set({ phase: 'signed-out', checking: false, email: null, identity: null, message: null, lastSyncedAt: null, amounts: null });
    // A first look still open belongs to the account that just left: whoever signs in next must not get it
    const ui = useUiStore.getState();
    if (ui.signInView === 'welcome') ui.setSignInOpen(ui.signInOpen);
  };

  /** One sign-out at a time; remembers whether the person did it themselves (see `createSignOutRunner`) */
  const signOutRunner = createSignOutRunner({ getClient: getSupabase, online: () => navigator.onLine }, () => end());

  const watchLocalChanges = () => {
    // Only the data that is synced: moving between views or opening a task must not cause uploads
    useTaskStore.subscribe((state, previous) => {
      if (!engine || isAdopting()) return; // a copy of another window's save is that window's to upload
      if (
        state.tasks !== previous.tasks
        || state.lists !== previous.lists
        || state.listGroups !== previous.listGroups
        || state.categories !== previous.categories
        || state.customTimePresets !== previous.customTimePresets
        || state.disabledBuiltInPresets !== previous.disabledBuiltInPresets
      ) {
        failures = 0;
        if (!isWaiting(get().phase)) schedule(UPLOAD_DELAY_MS);
      }
    });
    const recheck = () => {
      if (!engine || document.visibilityState === 'hidden') return;
      if (Date.now() - lastRunAt < MIN_CHECK_INTERVAL_MS) return;
      failures = Math.min(failures, MAX_AUTO_FAILURES - 1); // the retries may have stopped: coming back is worth one more try
      schedule(0);
    };
    /**
     * Uploads what was changed while offline.
     *
     * Robustness / pitfalls guarded against:
     * - A long time offline uses up the automatic retries, and changes would then wait for "Sync now": the count starts again.
     * - A connection that drops and returns all the time: still at most one check per interval, but a check that comes too
     *   early is put off, not dropped, because no other event may follow.
     * - An open conflict question or an account without a plan: `runSync` and `schedule` do nothing then.
     */
    const backOnline = () => {
      failures = 0;
      schedule(Math.max(0, lastRunAt + MIN_CHECK_INTERVAL_MS - Date.now()));
    };
    window.addEventListener('focus', recheck);
    window.addEventListener('online', backOnline);
    document.addEventListener('visibilitychange', recheck);
    // Leaving the app with an upload still waiting: do it now, because a phone may stop the page before the wait is over, and a
    // reminder that was just set would not reach the server
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden' && timer) schedule(0);
    });
  };

  return {
    phase: isSyncConfigured ? 'signed-out' : 'off',
    checking: false,
    email: null,
    identity: null,
    authNotice: null,
    message: null,
    lastSyncedAt: null,
    amounts: null,
    authBusy: false,

    init: () => {
      void tidySyncRecords(); // also without a server: one that was removed can have left records behind
      // Another tab saved or removed the server: this tab still holds the old one, so start over with the new one
      window.addEventListener('storage', (event) => {
        if (event.key === SERVER_CONFIG_KEY || (event.key === null && event.storageArea === localStorage)) window.location.reload();
      });
      if (!isSyncConfigured || started) return;
      started = true;
      set({ checking: true }); // until the client says who is signed in
      setProfileHooks({
        limit: () => profileLimit(isPlanRequired, get()),
        beforeSwitch: flushBeforeSwitch,
        removeCloud: async (profileId) => {
          await cloudProfiles?.remove(profileId);
        },
        // Through the account's list, so a profile that was never synced is not made there without its data
        labelChanged: () => { void reconcileProfiles(); },
      });
      watchLocalChanges();
      // What the address said, read BEFORE the Supabase client touches it (it removes a used code), so a failed return can be explained
      const arrival = readAuthReturn(window.location.href);
      const settle = (getSession: () => Promise<{ hasSession: boolean; error?: { message?: string; code?: string } | null }>) => settleAuthReturn({
        arrival,
        getSession,
        href: () => window.location.href,
        replaceUrl: (url) => window.history.replaceState(window.history.state, '', url),
        online: () => navigator.onLine,
      }).then((notice) => {
        if (!notice) return;
        set({ authNotice: notice });
        useUiStore.getState().setSignInOpen(true);
      });
      // Back from GitHub: open the page the person was on. Applied before the first screen is drawn (this runs before the app
      // renders), so the router reads it like any shared link. Taken (and so forgotten) on every start, used only for a return.
      const place = takeReturnPlace(tabStorage(), Date.now());
      const address = returnAddress(window.location.href, arrival.kind, place);
      if (address) {
        try { window.history.replaceState(window.history.state, '', address); } catch { /* the app opens where it normally would */ }
      }
      // Back from GitHub restores this page from memory with its old state: end any wait so the dialog is usable
      window.addEventListener('pageshow', (event) => {
        // Back from GitHub: the redirect is over and nothing is coming back, so the kept place is forgotten too. (It is NOT
        // forgotten when the wait merely times out: the page may still be on its way to GitHub, and the place is needed then.
        // An entry nobody uses ends by itself after 10 minutes.)
        if (event.persisted) { githubStarter.cancel(); clearReturnPlace(tabStorage()); set({ authBusy: false }); }
      });
      void getSupabase().then((client) => {
        client.auth.onAuthStateChange((event, session) => {
          // Don't call back into Supabase from inside this callback (it can deadlock): defer a tick
          setTimeout(() => {
            // Somebody else is signed in now, and this tab never heard that the first one left (it was asleep, or a sign-in with GitHub
            // came back in another tab): start over, or the first one's data would go on to the other account
            const changed = session !== null && account !== null && session.user.id !== account;
            if (changed) end();
            if (session && (changed || event === 'INITIAL_SESSION' || event === 'SIGNED_IN')) {
              if (!engine) {
                begin(session).catch((error: unknown) => {
                  set({ phase: 'error', checking: false, message: error instanceof Error ? error.message : String(error) });
                });
              }
            } else if (!session && (event === 'SIGNED_OUT' || event === 'INITIAL_SESSION')) {
              const current = get().phase;
              // A session that ended by itself (expired, revoked, signed out in another window or on another device) is
              // explained, so the screen never flips to "Sign in" with no reason
              if (event === 'SIGNED_OUT' && shouldExplainSignOut({ wasSignedIn: current !== 'signed-out' && current !== 'off', now: Date.now(), ownSignOutAt: signOutRunner.ownSignOutAt(), ownSignOutRunning: signOutRunner.isRunning() })) {
                const text = 'Your tasks are still on this device. Sign in again to keep syncing.';
                set({ authNotice: `You were signed out. ${text}` });
                useToastStore.getState().showWarning('You were signed out', text);
              }
              end();
            }
          }, 0);
        });
        // Wait for the client to read the address, then explain a sign-in that did not complete and clean the address
        void settle(async () => {
          const { data, error } = await client.auth.getSession();
          return { hasSession: !!data.session, error };
        });
      }).catch((error: unknown) => {
        set({ phase: 'error', checking: false, message: error instanceof Error ? error.message : String(error) });
        // The client could not load, so it never read the address: still explain a failed return and clean the address
        void settle(() => Promise.reject(error));
      });
    },

    signIn: async (email, password) => {
      set({ authBusy: true });
      try {
        const client = await getSupabase();
        const { error } = await client.auth.signInWithPassword({ email, password });
        return error ? error.message : null;
      } catch (error) {
        return error instanceof Error ? error.message : String(error);
      } finally {
        set({ authBusy: false });
      }
    },

    signUp: async (email, password) => {
      set({ authBusy: true });
      try {
        const client = await getSupabase();
        const { data, error } = await client.auth.signUp({ email, password });
        if (error) return error.message;
        return data.session ? null : CHECK_EMAIL_MESSAGE;
      } catch (error) {
        return error instanceof Error ? error.message : String(error);
      } finally {
        set({ authBusy: false });
      }
    },

    /**
     * Robustness / pitfalls guarded against: see `createGitHubStarter` (double click, sign-out while starting, lost
     * response, blocked redirect, offline, an unexpected address) and `settleAuthReturn` (stale or reused address, errors in
     * the address, tokens left in the address bar).
     * - `authBusy` is set before the first wait and cleared in `finally`, so the button is never stuck and a second press
     *   is refused while the first is starting.
     * - Nothing here starts sync: the person is signed in only when the auth listener (see `init`) sees the session.
     */
    signInWithGitHub: async () => {
      if (get().authBusy) return 'Please wait, signing in.';
      set({ authBusy: true, authNotice: null });
      try {
        return await githubStarter.start();
      } finally {
        set({ authBusy: false });
      }
    },

    clearAuthNotice: () => set((state) => (state.authNotice ? { authNotice: null } : state)),

    /**
     * Signs out. `local` (the default) ends the session on this device only; `global` ends it on every device. Resolves with
     * a message only when it did not sign out.
     *
     * Robustness / pitfalls guarded against: see `performSignOut` (other devices must not be signed out by the normal
     * button, a failed server call, a session that is still there, a client that will not load).
     * - Sign-out while a GitHub sign-in is still starting: the start is cancelled first, so the page does not move to GitHub
     *   after the person signed out.
     * - The engine is ended (`end`) ONLY when the client confirms no session is left, so this device never shows "signed out"
     *   while a session would come back at the next reload, and never keeps syncing for an account the person left.
     * - Pressed twice, or pressed while a sign-out is running: the second press shares the first's answer, so there is one
     *   request, and a failure is shown to both presses (never read as success). A failed sign-out can be tried again.
     *   The data on this device is kept either way.
     */
    signOut: async (scope = 'local') => {
      githubStarter.cancel();
      if (navigator.onLine && !signOutRunner.isRunning()) await leavePush(); // at most a few seconds, and it never fails
      const problem = await signOutRunner.run(scope); // a press during a running sign-out gets that sign-out's own answer
      if (problem) void retryPush(); // still signed in: this device wants its reminders again
      return problem;
    },

    /**
     * Robustness / pitfalls guarded against:
     * - Only from `needs-plan`, and one at a time (`authBusy`), so pressing it twice makes one lookup.
     * - Still no plan, or the lookup failing: the person stays on `needs-plan` with a plain sentence, never in an error state, and
     *   `authBusy` is released in `finally`, so it can be pressed again. A plan found starts sync through `begin`, the same
     *   single start as a sign-in (so the start gate applies).
     */
    recheckPlan: async () => {
      if (get().phase !== 'needs-plan' || get().authBusy) return;
      set({ authBusy: true });
      let looked = false;
      try {
        const limit = 15_000;
        const client = await withTimeout(getSupabase(), limit);
        const { data } = await withTimeout(client.auth.getSession(), limit);
        // Signed out (or switched) while waiting: that session is not this person's any more, so nothing is started for it
        if (data.session && get().phase === 'needs-plan') {
          await begin(data.session);
          looked = true;
        }
      } catch { /* stays on needs-plan */ } finally {
        set({ authBusy: false });
      }
      if (get().phase === 'needs-plan') {
        set({ message: looked ? 'No plan found yet. If you just paid, wait a minute and check again.' : 'Could not check right now. Please try again when you are online.' });
      }
    },

    syncNow: async () => {
      failures = 0;
      if (get().phase === 'syncing') return;
      if (isWaiting(get().phase) || !engine) return;
      set({ phase: 'syncing', message: null }); // shown at once: reading the profile list can take a while. `runSync` ends it
      await reconcileProfiles();
      await runSync();
    },

    /**
     * Robustness / pitfalls guarded against:
     * - Switching server while signed in or syncing: refused unless the phase is 'off' or 'signed-out', so no running
     *   engine ever talks to a server the page was not started with (the page reloads to pick the new one up).
     * - A server that is not there, not Supabase, or rejects the key: checked first and NOT saved; an unreachable
     *   server is reported as "could not check", never as "wrong", and nothing is retried.
     * - Two quick presses: `authBusy` makes the second one return at once, so only one check and save runs.
     * - A failed save (storage blocked): reported, and the reload is skipped, so the page never claims a server it
     *   did not keep.
     */
    chooseServer: async (url, anonKey) => {
      const { phase, authBusy } = get();
      if (authBusy) return 'Please wait, checking the server.';
      if (phase !== 'off' && phase !== 'signed-out') return 'Sign out before changing the server.';
      const input = validateServerInput(url, anonKey);
      if (!input.ok) return input.message;
      set({ authBusy: true });
      try {
        const check = await checkServer(input.config);
        if (check === 'bad-key') return 'The server did not accept this key. Copy the public "anon" key from Project Settings > API.';
        if (check === 'not-supabase') return 'That address did not answer like a Supabase project. Check it and try again.';
        if (check === 'unreachable') return 'Could not reach that address. Check it and your connection, then try again. Nothing was saved.';
        if (get().phase !== 'off' && get().phase !== 'signed-out') return 'Sign out before changing the server.';
        if (!saveServerConfig(localStorage, input.config)) return 'Could not save the server on this device (browser storage is full or blocked).';
      } finally {
        set({ authBusy: false });
      }
      window.location.reload();
      return null;
    },

    forgetServer: async () => {
      const { phase } = get();
      if (phase !== 'signed-out') return phase === 'off' ? null : 'Sign out before changing the server.';
      if (!clearServerConfig(localStorage)) return 'Could not remove the server (browser storage is blocked).';
      window.location.reload();
      return null;
    },

    resolveConflict: async (choice) => {
      if (!engine || get().phase !== 'conflict') return;
      set({ phase: 'syncing', message: null });
      const running = engine;
      const outcome = await running.resolve(choice);
      if (engine !== running) return;
      apply(outcome);
    },

    keepDeletedProfile: async () => {
      if (!engine || get().phase !== 'deleted') return;
      set({ phase: 'syncing', message: null });
      const running = engine;
      const outcome = await running.restore();
      if (engine !== running) return;
      apply(outcome);
    },

    deleteProfileHere: () => {
      if (!engine || get().phase !== 'deleted') return;
      const problem = useProfileStore.getState().removeActive();
      if (problem) set({ message: problem });
    },
  };
});
