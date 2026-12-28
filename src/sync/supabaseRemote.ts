import type { SupabaseClient } from '@supabase/supabase-js';
import type { PushResult, RemoteSnapshot, RemoteStore } from './syncCore.ts';
import { resolveServer } from './serverConfig.ts';
import { parseGitHubFlag } from './authFlow.ts';
import { NoPlanError, PLAN_FUNCTION } from './syncPlan.ts';

const TABLE = 'user_snapshots';
/** Give up on a request after this long; the result is then "unknown", never "failed" */
const REQUEST_TIMEOUT_MS = 20_000;
/** Postgres: "insufficient privilege", also what row-level security answers to a write it does not allow */
const NOT_ALLOWED = '42501';
/** The REST service: "there is no such function", so this server has no plans (hosted-plan.sql was never run on it) */
const NO_SUCH_FUNCTION = 'PGRST202';

// The server built into this copy of the app wins; otherwise the one entered on this device (see serverConfig.ts).
// Read once at load: changing the server reloads the page, so the client below never sees two servers.
const server = resolveServer(
  import.meta.env.VITE_SUPABASE_URL as string | undefined,
  import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined,
  typeof localStorage === 'undefined' ? undefined : localStorage,
);
const url = server?.config.url;
const anonKey = server?.config.anonKey;

/** Sync is on only when a server is known: built in at build time, or entered under Settings > Account (see README). */
export const isSyncConfigured = server !== null;
/**
 * "Continue with GitHub" is offered only when the build says so (VITE_GITHUB_LOGIN=true) AND sync is on. The flag cannot know
 * whether the GitHub provider is really enabled in Supabase; if it is not, the person gets a plain message (see authFlow.ts).
 */
export const isGitHubLoginEnabled = isSyncConfigured && parseGitHubFlag(import.meta.env.VITE_GITHUB_LOGIN as string | undefined);
/**
 * The monthly sync plan is asked for only by a copy of the app built for it (VITE_SYNC_PLAN_REQUIRED=true) AND only on the
 * server built into it. A server the person entered themselves (their own Supabase) is never asked for a plan.
 */
export const isPlanRequired = server?.source === 'build' && parseGitHubFlag(import.meta.env.VITE_SYNC_PLAN_REQUIRED as string | undefined);
/** Where the server comes from: 'build' (cannot be changed in the app), 'device' (can), or null when none */
export const syncServerSource = server?.source ?? null;
/** The server's address, for showing in Settings */
export const syncServerUrl = url ?? null;
/** A build with no server of its own lets the person enter one (the Content-Security-Policy is wide enough for that, see csp.ts) */
export const canChooseSyncServer = !(import.meta.env.VITE_SUPABASE_URL && import.meta.env.VITE_SUPABASE_ANON_KEY);

let clientPromise: Promise<SupabaseClient> | null = null;

/**
 * The Supabase client, loaded on first use so people who never sign in don't download it.
 * The key here is the public "anon" key: what it may do is decided by the row-level security
 * rules in supabase/schema.sql, not by keeping the key secret.
 */
export function getSupabase(): Promise<SupabaseClient> {
  if (!url || !anonKey) return Promise.reject(new Error('Sync is not set up for this copy of the app.'));
  if (!clientPromise) {
    const loading = import('@supabase/supabase-js').then(({ createClient }) =>
      // PKCE: GitHub sends the person back with a one-time `?code=` (in the query, which hash routes never touch) instead of
      // tokens in the `#...` part. The client swaps the code for a session and removes it from the address (see githubSignIn.ts).
      createClient(url, anonKey, { auth: { persistSession: true, autoRefreshToken: true, flowType: 'pkce' } }),
    );
    clientPromise = loading;
    // A failed load (offline, chunk missing) must not be remembered: the next call tries again instead of failing until a reload
    loading.catch(() => { if (clientPromise === loading) clientPromise = null; });
  }
  return clientPromise;
}

/** Runs a request but stops waiting after the timeout (the request itself may still finish). */
function withTimeout<T>(work: PromiseLike<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('The request timed out.')), REQUEST_TIMEOUT_MS);
    Promise.resolve(work).then(
      (value) => { clearTimeout(timer); resolve(value); },
      (error: unknown) => { clearTimeout(timer); reject(error); },
    );
  });
}

/** The name and colour of a profile, written along with its data so other devices can list the account's profiles */
export interface ProfileLabel {
  name: string;
  color: string;
  updatedAt: string;
}

/**
 * The cloud copy of one profile's data (one row per account AND profile).
 *
 * Robustness / pitfalls guarded against:
 * - Concurrent writers: an update only matches the row while `version` still equals the version this device
 *   last saw (`.eq('version', base)`), and sets version = base + 1. The check and the write are ONE statement
 *   in the database, so two devices can't both win; the loser gets zero rows back and reports a conflict.
 *   The database trigger also refuses any version jump other than +1.
 * - First upload racing another device's first upload: the insert hits the primary key (error 23505), which is
 *   reported as a conflict, not an error.
 * - Another account's row: every request is also filtered by `user_id`, and row-level security refuses anything
 *   that isn't the signed-in user's own row, even if this code were wrong.
 * - Another PROFILE's row: every request is also filtered by `profile_id`, so saving "Work" can never touch
 *   "Personal". The profile is fixed when this object is made (the page reloads to change profile).
 * - Lost acknowledgement / timeout: the call throws (it does NOT report "conflict" or "ok"), so the engine treats
 *   the outcome as unknown and checks on the next sync instead of retrying blindly.
 * - Not allowed (error 42501: row-level security, for example an account whose plan ended): the database answered and undid the
 *   statement, so this is reported as 'refused', not thrown. No other error is treated as certain.
 * - Verifying the effect: an update is only a success when the database returns the row with the new version.
 */
export function createSupabaseRemote(client: SupabaseClient, userId: string, profileId: string, getLabel: () => ProfileLabel): RemoteStore {
  const labelColumns = () => {
    const label = getLabel();
    return { profile_name: label.name, profile_color: label.color, profile_updated_at: label.updatedAt };
  };
  return {
    async fetch(): Promise<RemoteSnapshot | null> {
      const { data, error } = await withTimeout(
        client.from(TABLE).select('payload, version, updated_at').eq('user_id', userId).eq('profile_id', profileId).maybeSingle(),
      );
      if (error) throw new Error(error.message);
      if (!data) return null;
      return { payload: String(data.payload), version: Number(data.version), updatedAt: String(data.updated_at) };
    },

    async push(payload: string, baseVersion: number | null): Promise<PushResult> {
      if (baseVersion === null) {
        const { error } = await withTimeout(client.from(TABLE).insert({ user_id: userId, profile_id: profileId, payload, version: 1, ...labelColumns() }));
        if (!error) return { ok: true, version: 1 };
        if (error.code === '23505') return { ok: false, reason: 'conflict' };
        if (error.code === NOT_ALLOWED) return { ok: false, reason: 'refused', message: error.message };
        throw new Error(error.message);
      }
      const { data, error } = await withTimeout(
        client
          .from(TABLE)
          .update({ payload, version: baseVersion + 1 }) // the name/colour are only ever changed by `updateCloudLabel`, newest wins
          .eq('user_id', userId)
          .eq('profile_id', profileId)
          .eq('version', baseVersion)
          .select('version'),
      );
      if (error?.code === NOT_ALLOWED) return { ok: false, reason: 'refused', message: error.message };
      if (error) throw new Error(error.message);
      if (!data || data.length === 0) return { ok: false, reason: 'conflict' };
      const saved = Number((data[0] as { version: unknown }).version);
      if (saved !== baseVersion + 1) throw new Error('The cloud answered with an unexpected version.');
      return { ok: true, version: saved };
    },
  };
}

/** One profile of the account as the cloud lists it (its data is not downloaded) */
export interface CloudProfileRow {
  id: string;
  name: string;
  color: string;
  updatedAt: string;
}

/** Rows per request. A server can be set to answer fewer; the count it sends along says whether there are more. */
const PROFILES_PER_PAGE = 500;
const MAX_PROFILE_PAGES = 10;
/** No further page is asked for after this long: the first upload waits for the list */
const LIST_TIME_LIMIT_MS = 20_000;

/**
 * The account's list of profiles: who they are, not what is in them.
 *
 * Robustness / pitfalls guarded against:
 * - Another account's or profile's rows: filtered by `user_id` (and by RLS); changes are filtered by `profile_id` too.
 * - Two devices renaming at once: a label update only matches while the cloud's label is OLDER than the one being
 *   sent (`.lt('profile_updated_at', ...)`), in one statement, so the newest change wins no matter who arrives first.
 * - Deleting: "removed" is only reported when the delete itself returned the row, or when there is certainly none. A delete
 *   that removed nothing proves little: a server with plans hides the rows of an account whose plan ended. So the server is
 *   asked about the plan, and only then is the row looked for. In that order a plan that ends or is renewed in between
 *   can't hide the row: it would have to be renewed and end again between these requests.
 * - Deleting again after a lost answer: nothing is left to delete, which is confirmed the same way and succeeds.
 * - Bounded: a listing stops after MAX_PROFILE_PAGES pages or LIST_TIME_LIMIT_MS and then says that it is not `complete`. A page starts after the
 *   last id of the one before, so a profile added or deleted meanwhile can't shift another one out of the list.
 * - A page cut short by the server's own row limit: not taken for the last one, because the server counts the rows from
 *   there on in the same request. Without a count, or with an empty page although rows are left, it is not `complete`.
 */
export function createCloudProfiles(client: SupabaseClient, userId: string) {
  return {
    async list(): Promise<{ profiles: CloudProfileRow[]; complete: boolean }> {
      const profiles: CloudProfileRow[] = [];
      const startedAt = Date.now();
      for (let page = 0; page < MAX_PROFILE_PAGES && Date.now() - startedAt < LIST_TIME_LIMIT_MS; page++) {
        const all = client.from(TABLE).select('profile_id, profile_name, profile_color, profile_updated_at', { count: 'exact' }).eq('user_id', userId);
        const rest = page === 0 ? all : all.gt('profile_id', profiles[profiles.length - 1].id);
        const { data, error, count } = await withTimeout(rest.order('profile_id').limit(PROFILES_PER_PAGE));
        if (error) throw new Error(error.message);
        for (const row of data ?? []) {
          profiles.push({
            id: String(row.profile_id),
            name: String(row.profile_name),
            color: String(row.profile_color),
            updatedAt: String(row.profile_updated_at),
          });
        }
        const received = (data ?? []).length;
        if (count !== null && received >= count) return { profiles, complete: true };
        if (received === 0) break;
      }
      return { profiles, complete: false };
    },

    /** Sends a newer name/colour. Does nothing (and is not an error) when the cloud already has a newer one or no row yet. */
    async updateLabel(profileId: string, label: ProfileLabel): Promise<void> {
      const { error } = await withTimeout(
        client
          .from(TABLE)
          .update({ profile_name: label.name, profile_color: label.color, profile_updated_at: label.updatedAt })
          .eq('user_id', userId)
          .eq('profile_id', profileId)
          .lt('profile_updated_at', label.updatedAt),
      );
      if (error) throw new Error(error.message);
    },

    /** Removes the profile's cloud copy. Throws unless the row is confirmed gone (`NoPlanError` when only a plan is missing). */
    async remove(profileId: string): Promise<void> {
      const { data: removed, error } = await withTimeout(
        client.from(TABLE).delete().eq('user_id', userId).eq('profile_id', profileId).select('profile_id'),
      );
      if (error) throw new Error(error.message);
      if (removed && removed.length > 0) return;
      const { data: hasPlan, error: planError } = await withTimeout(client.rpc(PLAN_FUNCTION));
      if (hasPlan === false) throw new NoPlanError();
      if (planError ? planError.code !== NO_SUCH_FUNCTION : hasPlan !== true) {
        throw new Error('the server did not say whether its copy is gone');
      }
      const { data, error: checkError } = await withTimeout(
        client.from(TABLE).select('profile_id').eq('user_id', userId).eq('profile_id', profileId).maybeSingle(),
      );
      if (checkError) throw new Error(checkError.message);
      if (data) throw new Error('The cloud copy of this profile is still there.');
    },
  };
}

export type CloudProfiles = ReturnType<typeof createCloudProfiles>;
