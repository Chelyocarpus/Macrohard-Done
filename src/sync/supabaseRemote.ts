import type { SupabaseClient } from '@supabase/supabase-js';
import { rowKey } from './rows.ts';
import { RefusedError, type RemoteItem, type RemoteProfile, type SyncPoint } from './syncEngine.ts';
import { withTimeout } from './withTimeout.ts';
import { resolveServer } from './serverConfig.ts';
import { parseGitHubFlag } from './authFlow.ts';

/** Give up on a request after this long; the result is then "unknown", never "failed" */
const REQUEST_TIMEOUT_MS = 20_000;
/** A page of items can be many megabytes, so a slow connection gets more time for it */
const ITEMS_TIMEOUT_MS = 90_000;
/** No such table or function, from the REST service and from Postgres: the server was set up for an older version of the app */
const NOT_THERE = ['PGRST205', 'PGRST202', '42P01', '42883'];
const SERVER_TOO_OLD = 'The sync server is not ready for this version of the app. Its owner has to run supabase/schema.sql on it again (see the README).';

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
 * The sync plan is asked for only by a copy of the app built for it (VITE_SYNC_PLAN_REQUIRED=true) AND only on the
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

interface Answer<T> {
  data: T;
  error: { code?: string; message: string } | null;
  count?: number | null;
}

/**
 * Waits for a request, but not for ever. Throws a `RefusedError` when the database itself answered with an error: it has undone the
 * statement then, so nothing was saved. Any other error (no answer, a timeout, a server in between) says nothing about that.
 */
async function ask<T>(request: PromiseLike<Answer<T>>, ms = REQUEST_TIMEOUT_MS): Promise<{ data: T; count: number | null }> {
  const { data, error, count } = await withTimeout(Promise.resolve(request), ms);
  if (!error) return { data, count: count ?? null };
  const code = error.code ?? '';
  if (NOT_THERE.includes(code)) throw new RefusedError(SERVER_TOO_OLD);
  // Five characters: a code of Postgres. Those with 08 are about the connection, so they are not certain.
  throw /^(?!08)[0-9A-Z]{5}$/.test(code) ? new RefusedError(error.message) : new Error(error.message);
}

/** The name and colour of a profile, kept with its data so other devices can list the account's profiles */
export interface ProfileLabel {
  name: string;
  color: string;
  updatedAt: string;
}

const saveLabel = (client: SupabaseClient, userId: string, profileId: string, label: ProfileLabel, restore: boolean) =>
  ask<unknown>(client.rpc('save_sync_profile', { p_user_id: userId, p_profile_id: profileId, p_name: label.name, p_color: label.color, p_label_updated_at: label.updatedAt, p_restore: restore }));

/** Items per request. A server can be set to answer fewer; the count it sends along says whether there are more. */
const ITEMS_PER_PAGE = 500;
/** A profile holds at most 20 MB, and each item counts as at least 100 bytes */
const MAX_ITEM_PAGES = 1000;

/** The point in an answer of the two functions that save */
function pointOf(answer: { generation?: unknown; seq?: unknown }): SyncPoint {
  const point = { generation: String(answer.generation ?? ''), seq: Number(answer.seq) };
  if (!point.generation || !Number.isSafeInteger(point.seq)) throw new Error('The server gave an answer this app does not understand.');
  return point;
}

/**
 * One profile of the account on the server.
 *
 * Robustness / pitfalls guarded against:
 * - Several devices saving at once: the server compares, in the same transaction as the save, what this device has seen with
 *   what there is, and refuses a save that is behind (see `save_sync_items` in supabase/schema.sql).
 * - Another account's or profile's rows: reading is filtered by both ids, and the server lets everybody read only their own. The
 *   functions that save refuse when somebody else is signed in by now: the client sends the sign-in of the moment, and that can have
 *   changed in another tab.
 * - Lost answer or timeout: the call throws, so the engine treats the outcome as unknown and reads back at the next sync.
 * - Saved, but not what was sent: a save only counts when the server's number rose by exactly the number of changes.
 * - A page cut short by the server's own row limit: not taken for the last one, because the server counts the rows from there on in
 *   the same request. Without a count, without progress, or after MAX_ITEM_PAGES, it throws: part of the items is never taken for all.
 * - Items saved while the pages are read: they move to a higher number, so a later page has them.
 */
export function createRemoteProfile(client: SupabaseClient, userId: string, profileId: string, getLabel: () => ProfileLabel): RemoteProfile {
  return {
    async read() {
      const { data } = await ask<{ generation: unknown; seq: unknown; size: unknown; deleted_at: unknown } | null>(
        client.from('sync_profiles').select('generation, seq, size, deleted_at').eq('user_id', userId).eq('profile_id', profileId).maybeSingle(),
      );
      return data && { ...pointOf(data), size: Number(data.size), deleted: data.deleted_at !== null };
    },

    async readItems(seq) {
      const items: RemoteItem[] = [];
      for (let page = 0; page < MAX_ITEM_PAGES; page++) {
        const { data, count } = await ask(
          client.from('sync_items').select('kind, item_id, data, seq', { count: 'exact' })
            .eq('user_id', userId).eq('profile_id', profileId).gt('seq', items.at(-1)?.seq ?? seq).order('seq').limit(ITEMS_PER_PAGE),
          ITEMS_TIMEOUT_MS,
        );
        const rows = data ?? [];
        for (const row of rows) items.push({ key: rowKey(String(row.kind), String(row.item_id)), data: row.data === null ? null : String(row.data), seq: Number(row.seq) });
        if (count !== null && rows.length >= count) return items;
        if (rows.length === 0) break;
      }
      throw new Error('not all of it could be read');
    },

    async create(restore) {
      const { data } = await saveLabel(client, userId, profileId, getLabel(), restore);
      const answer = (data ?? {}) as { status?: unknown; generation?: unknown; seq?: unknown };
      if (answer.status === 'saved') return { status: 'saved', ...pointOf(answer) };
      if (answer.status === 'deleted' || answer.status === 'no-plan') return { status: answer.status };
      throw new Error('The server gave an answer this app does not understand.');
    },

    async save(seen, changes) {
      const { data } = await ask<unknown>(client.rpc('save_sync_items', {
        p_user_id: userId,
        p_profile_id: profileId,
        p_generation: seen.generation,
        p_base: seen.seq,
        p_items: changes.map(({ kind, id, data: item }) => (item === null ? { kind, id, deleted: true } : { kind, id, data: item })),
      }));
      const answer = (data ?? {}) as { status?: unknown; generation?: unknown; seq?: unknown };
      switch (answer.status) {
        case 'saved': {
          const point = pointOf(answer);
          if (point.generation !== seen.generation || point.seq !== seen.seq + changes.length) throw new Error('The server answered with an unexpected number.');
          return { status: 'saved', ...point };
        }
        case 'behind':
        case 'missing':
        case 'deleted':
        case 'no-plan':
        case 'full':
        case 'item-size':
          return { status: answer.status };
        default:
          throw new Error('The server gave an answer this app does not understand.');
      }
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
 * - Another account's rows: the list is filtered by `user_id` (and by the server), and the functions refuse when somebody else is
 *   signed in by now.
 * - Two devices renaming at once: the server compares the times while it holds the row, so the newest change wins no matter who
 *   arrives first.
 * - Deleting: "removed" is only reported when the server says that the profile is deleted, or that there is none. That works
 *   without a plan too, and a repeated call after a lost answer gives the same answer.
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
        const all = client.from('sync_profiles').select('profile_id, name, color, label_updated_at', { count: 'exact' }).eq('user_id', userId).is('deleted_at', null);
        const rest = page === 0 ? all : all.gt('profile_id', profiles[profiles.length - 1].id);
        const { data, count } = await ask(rest.order('profile_id').limit(PROFILES_PER_PAGE));
        for (const row of data ?? []) {
          profiles.push({ id: String(row.profile_id), name: String(row.name), color: String(row.color), updatedAt: String(row.label_updated_at) });
        }
        const received = (data ?? []).length;
        if (count !== null && received >= count) return { profiles, complete: true };
        if (received === 0) break;
      }
      return { profiles, complete: false };
    },

    /** Sends a newer name or colour of a profile that is in the list. Does nothing when the account has a newer one, or the profile was deleted. */
    async updateLabel(profileId: string, label: ProfileLabel): Promise<void> {
      await saveLabel(client, userId, profileId, label, false);
    },

    /** Deletes the profile in the account. Throws unless it is confirmed gone. */
    async remove(profileId: string): Promise<void> {
      const { data } = await ask<unknown>(client.rpc('delete_sync_profile', { p_user_id: userId, p_profile_id: profileId }));
      if (data !== 'deleted' && data !== 'missing') throw new Error('the server did not say whether its copy is gone');
    },
  };
}

export type CloudProfiles = ReturnType<typeof createCloudProfiles>;
