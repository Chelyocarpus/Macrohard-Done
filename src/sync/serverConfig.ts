import { safeOrigin } from '../utils/csp.ts';
import type { KeyValueStorage } from '../utils/profiles.ts';

/**
 * Which Supabase server sync talks to, when the build was made without one.
 *
 * A build that has `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` uses those and ignores everything here. A build without
 * them (the release zip, the Docker image, a deploy button) lets the person enter their own server under Settings > Account.
 * The choice belongs to the device, not to a profile, so it is saved under one key of its own.
 */

/** Where the device remembers the server (one JSON value, so the address and key can never be saved apart) */
export const SERVER_CONFIG_KEY = 'done-sync-server';

/** Give up on the reachability check after this long; the result is then "unreachable", not a failure of the server */
export const CHECK_TIMEOUT_MS = 8_000;
const MAX_KEY_LENGTH = 2_000;

export interface ServerConfig {
  /** The origin of the Supabase project, such as https://abc.supabase.co */
  url: string;
  /** The public "anon" (or publishable) key */
  anonKey: string;
}

export type ServerInput =
  | { ok: true; config: ServerConfig }
  | { ok: false; field: 'url' | 'key'; message: string };

/** The `role` claim of a JWT-shaped key, or null when it is not one (new-style `sb_...` keys are not JWTs) */
function jwtRole(key: string): string | null {
  const parts = key.split('.');
  if (parts.length !== 3) return null;
  try {
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const payload: unknown = JSON.parse(atob(base64 + '='.repeat((4 - (base64.length % 4)) % 4)));
    if (payload && typeof payload === 'object' && 'role' in payload && typeof payload.role === 'string') return payload.role;
  } catch {
    // not a readable token
  }
  return null;
}

/**
 * Checks what the person typed. Nothing is saved or sent here.
 *
 * Robustness / pitfalls guarded against:
 * - A secret key pasted by mistake (`service_role` token, or an `sb_secret_` key): refused, because the value would sit in
 *   this browser's storage and bypass the row-level security that protects every account's data.
 * - A typo that points the app at the wrong place: only an https address (or http on localhost) is accepted, and only its
 *   origin is kept, so a pasted dashboard or `/rest/v1` address still works and can't carry a path or query along.
 * - Stray spaces or line breaks from copying: trimmed; a key with whitespace inside is refused.
 */
export function validateServerInput(urlText: string, keyText: string): ServerInput {
  const origin = safeOrigin(urlText);
  if (!origin) return { ok: false, field: 'url', message: 'Enter the project address, such as https://abc.supabase.co. It must start with https:// (http:// only works for localhost).' };
  const anonKey = keyText.trim();
  if (!anonKey) return { ok: false, field: 'key', message: 'Enter the public anon key (Project Settings > API).' };
  if (anonKey.length > MAX_KEY_LENGTH || /\s/.test(anonKey)) return { ok: false, field: 'key', message: 'That does not look like a key. Copy it again without spaces or line breaks.' };
  if (anonKey.startsWith('sb_secret_') || jwtRole(anonKey) === 'service_role') {
    return { ok: false, field: 'key', message: 'That is a secret key. Never use it here: use the public "anon" key instead.' };
  }
  return { ok: true, config: { url: origin, anonKey } };
}

/** The saved server, or null when none is saved or the saved value is damaged (it is checked again like new input) */
export function loadServerConfig(storage: KeyValueStorage | undefined): ServerConfig | null {
  try {
    const raw = storage?.getItem(SERVER_CONFIG_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    const { url, anonKey } = parsed as Record<string, unknown>;
    if (typeof url !== 'string' || typeof anonKey !== 'string') return null;
    const checked = validateServerInput(url, anonKey);
    return checked.ok ? checked.config : null;
  } catch {
    return null;
  }
}

/**
 * Saves the server on this device.
 *
 * Robustness / pitfalls guarded against:
 * - Invalid input: the value is validated again here, so no caller can store an address or key that `validateServerInput` refuses.
 * - Half a setting: address and key are ONE stored value, written in one call, so a reload can't see a new address with the old key.
 * - Storage full or blocked (private mode): the write is wrapped, and "saved" is only reported after the value is read back
 *   and equals what was written; otherwise the old setting is restored and the result is `false`.
 */
export function saveServerConfig(storage: KeyValueStorage | undefined, config: ServerConfig): boolean {
  if (!storage || !validateServerInput(config.url, config.anonKey).ok) return false;
  const previous = (() => { try { return storage.getItem(SERVER_CONFIG_KEY); } catch { return null; } })();
  const value = JSON.stringify({ url: config.url, anonKey: config.anonKey });
  try {
    storage.setItem(SERVER_CONFIG_KEY, value);
    if (storage.getItem(SERVER_CONFIG_KEY) === value) return true;
  } catch {
    // fall through to restore
  }
  try {
    if (previous === null) storage.removeItem(SERVER_CONFIG_KEY);
    else storage.setItem(SERVER_CONFIG_KEY, previous);
  } catch { /* nothing more to do */ }
  return false;
}

/** Forgets the saved server. True only when nothing is saved afterwards. */
export function clearServerConfig(storage: KeyValueStorage | undefined): boolean {
  if (!storage) return false;
  try {
    storage.removeItem(SERVER_CONFIG_KEY);
    return storage.getItem(SERVER_CONFIG_KEY) === null;
  } catch {
    return false;
  }
}

/** Where the server in use comes from: built into this copy of the app, or entered on this device */
export type ServerSource = 'build' | 'device';

/** The server to use, and where it came from. A server built into the app always wins. */
export function resolveServer(
  buildUrl: string | undefined,
  buildKey: string | undefined,
  storage: KeyValueStorage | undefined,
): { config: ServerConfig; source: ServerSource } | null {
  if (buildUrl && buildKey) return { config: { url: buildUrl, anonKey: buildKey }, source: 'build' };
  const saved = loadServerConfig(storage);
  return saved ? { config: saved, source: 'device' } : null;
}

export type ServerCheck = 'ok' | 'bad-key' | 'not-supabase' | 'unreachable';

/**
 * Asks the server whether it is a Supabase project that accepts this key (its public auth settings, which change nothing).
 *
 * Robustness / pitfalls guarded against:
 * - A hung server: the request is aborted after `timeoutMs`; the answer is `unreachable`, which means "could not tell",
 *   never "wrong".
 * - A wrong address that answers with something else (a web page, an error, other JSON): reported as `not-supabase`
 *   unless it returns the settings shape of Supabase's auth service (a JSON object with an `external` object).
 * - Only one request is made and nothing is retried.
 */
export async function checkServer(config: ServerConfig, fetchFn: typeof fetch = fetch, timeoutMs = CHECK_TIMEOUT_MS): Promise<ServerCheck> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchFn(`${config.url}/auth/v1/settings`, {
      headers: { apikey: config.anonKey },
      signal: controller.signal,
      cache: 'no-store',
    });
    if (response.status === 401 || response.status === 403) return 'bad-key';
    // A busy or failing server (rate limit, outage, gateway error) says nothing about the address: could not tell
    if (response.status === 408 || response.status === 429 || response.status >= 500) return 'unreachable';
    if (!response.ok) return 'not-supabase';
    // Supabase's auth settings always list the sign-in providers under `external`; other JSON does not
    const body: unknown = await response.json();
    const external = body && typeof body === 'object' ? (body as { external?: unknown }).external : undefined;
    return external && typeof external === 'object' && !Array.isArray(external) ? 'ok' : 'not-supabase';
  } catch (error) {
    // Unparseable body means the address answered, but not like Supabase
    if (error instanceof SyntaxError) return 'not-supabase';
    return 'unreachable';
  } finally {
    clearTimeout(timer);
  }
}
