/**
 * Plain helpers for signing in: the GitHub flag, the address GitHub sends the person back to, reading and cleaning
 * that returning address, plain-language error messages, how the account is shown, and the password hint.
 * No DOM, no stores, so each piece is unit-tested (authFlow.test.ts).
 *
 * Robustness / pitfalls guarded against:
 * - The GitHub flag is on only for the exact text "true" (any case, spaces ignored). A typo, "1", "yes" or an empty value
 *   is off, so a half-set build never shows a button that cannot work.
 * - The returning address is the app's own page WITHOUT the hash (a route such as `#/my-day`) and WITHOUT any query:
 *   Supabase adds `?code=` to it, and a hash in the middle would put that code after the route. A page opened from a file
 *   or any non-web address gets no redirect (null) instead of a made-up one. `index.html` is dropped so the address
 *   matches what is listed in Supabase.
 * - A returning address can carry a one-time code, a token or an error. All known names are removed from the query AND the
 *   hash, nothing else is touched (a `#/list/...` route and unrelated query values stay). An address with nothing to remove
 *   gives null, so the address is never rewritten for no reason.
 * - A raw error from GitHub or Supabase is never shown as is: known codes become plain sentences, an unknown one becomes a
 *   generic sentence, and a lost connection is called that, not "failed to fetch".
 */
/** The only hard password rule: at least this many characters (the strength hint is advice only) */
export const PASSWORD_MIN_LENGTH = 8;

/** The build flag for "Continue with GitHub" (VITE_GITHUB_LOGIN=true) */
export function parseGitHubFlag(value: string | undefined): boolean {
  return typeof value === 'string' && value.trim().toLowerCase() === 'true';
}

/** Where GitHub (through Supabase) should send the person back to: this page, without hash or query. Null when there is no web address. */
export function buildRedirectUrl(href: string): string | null {
  try {
    const url = new URL(href);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    return url.origin + url.pathname.replace(/index\.html$/i, '');
  } catch {
    return null;
  }
}

/** Names the sign-in service puts into the returning address (one-time code, tokens, errors) */
const AUTH_PARAMS = [
  'code', 'sb_flow_id', 'error', 'error_code', 'error_description',
  'access_token', 'refresh_token', 'provider_token', 'provider_refresh_token', 'expires_in', 'expires_at', 'token_type', 'type',
];

export type AuthReturnKind = 'none' | 'code' | 'error';

export interface AuthReturn {
  kind: AuthReturnKind;
  /** A plain sentence when kind is 'error' */
  message: string | null;
}

function paramsOf(url: URL): Map<string, string> {
  const found = new Map<string, string>();
  if (url.hash.startsWith('#') && !url.hash.startsWith('#/')) {
    new URLSearchParams(url.hash.slice(1)).forEach((value, key) => found.set(key, value));
  }
  url.searchParams.forEach((value, key) => found.set(key, value));
  return found;
}

/** What a returning address says: nothing for us, a one-time code to be exchanged, or an error from the sign-in */
export function readAuthReturn(href: string): AuthReturn {
  try {
    const params = paramsOf(new URL(href));
    if (params.has('error') || params.has('error_code') || params.has('error_description')) {
      return { kind: 'error', message: mapAuthError({ error: params.get('error') ?? undefined, code: params.get('error_code') ?? undefined, description: params.get('error_description') ?? undefined }) };
    }
    if (params.has('code') || params.has('access_token')) return { kind: 'code', message: null };
  } catch {
    // an address that can't be read has nothing for us
  }
  return { kind: 'none', message: null };
}

/** The address with every sign-in value removed, or null when there was nothing to remove */
export function cleanAuthAddress(href: string): string | null {
  try {
    const url = new URL(href);
    let changed = false;
    for (const name of AUTH_PARAMS) {
      if (url.searchParams.has(name)) { url.searchParams.delete(name); changed = true; }
    }
    if (url.hash.startsWith('#') && !url.hash.startsWith('#/')) {
      const hashParams = new URLSearchParams(url.hash.slice(1));
      if (AUTH_PARAMS.some((name) => hashParams.has(name))) { url.hash = ''; changed = true; }
    }
    return changed ? url.toString() : null;
  } catch {
    return null;
  }
}

/**
 * The address that opens the page the person was on (`place`, such as "#/settings") after a sign-in came back, or null to
 * leave the address alone.
 *
 * - A code stays in the address: the Supabase client still has to swap it for a session.
 * - An error is taken out, because Supabase writes it a second time after the `#`, where the place belongs. Nothing is lost:
 *   `readAuthReturn` has read it before this is called.
 * - Any other text after the `#` (tokens, a place of its own) is never replaced.
 */
export function returnAddress(href: string, arrival: AuthReturnKind, place: string | null): string | null {
  if (arrival === 'none' || !place) return null;
  const address = (arrival === 'error' ? cleanAuthAddress(href) ?? href : href).replace(/#$/, '');
  return address.includes('#') ? null : address + place;
}

export const STALE_LINK_MESSAGE = 'This sign-in link was already used or has expired. Please sign in again.';
export const OFFLINE_MESSAGE = 'You appear to be offline. Check your connection and try again.';
export const CANCELLED_MESSAGE = 'GitHub sign-in was cancelled, or GitHub did not give access. Nothing was changed. You can try again.';
const GENERIC_MESSAGE = 'Signing in with GitHub did not work. Nothing was changed. Please try again.';

export interface RawAuthError {
  /** `error` from the address, e.g. "access_denied" */
  error?: string;
  /** `error_code` from the address or the client, e.g. "bad_oauth_state" */
  code?: string;
  description?: string;
  /** The client's own message, for errors thrown instead of returned */
  message?: string;
}

/** A plain-language sentence for a sign-in error. Never the raw text, and never empty. */
export function mapAuthError(raw: RawAuthError): string {
  const code = (raw.code ?? '').toLowerCase();
  const error = (raw.error ?? '').toLowerCase();
  const text = `${raw.description ?? ''} ${raw.message ?? ''}`.toLowerCase();
  if (/failed to fetch|networkerror|load failed|network request failed|offline|timed out|timeout/.test(text)) return OFFLINE_MESSAGE;
  if (error === 'access_denied' || /access_denied|access denied|user denied|cancel/.test(text)) return CANCELLED_MESSAGE;
  if (['bad_oauth_state', 'bad_oauth_callback', 'flow_state_not_found', 'flow_state_expired', 'bad_code_verifier'].includes(code) || /code verifier|flow state|invalid flow|state (is )?(invalid|expired)|pkce/.test(text)) return STALE_LINK_MESSAGE;
  if (code === 'provider_disabled' || /provider is not enabled|unsupported provider/.test(text)) return 'GitHub sign-in is not turned on for this sign-in service yet. The person who runs this app needs to enable it.';
  if (code === 'provider_email_needs_verification' || /email.*(not|needs).*verif/.test(text)) return 'GitHub says your email address is not verified. Verify it on GitHub, then try again.';
  if (code === 'signup_disabled') return 'New accounts are turned off for this sign-in service.';
  if (error === 'server_error' || code === 'unexpected_failure' || /server error|unexpected failure|temporarily unavailable/.test(text)) return 'GitHub or the sign-in service had a problem. Wait a moment and try again.';
  return GENERIC_MESSAGE;
}

/** A thrown or returned error from the client, as a plain sentence. `online` is `navigator.onLine`. */
export function mapSignInError(error: unknown, online: boolean): string {
  if (!online) return OFFLINE_MESSAGE;
  const source = (error && typeof error === 'object' ? error : {}) as { code?: unknown; message?: unknown; name?: unknown };
  return mapAuthError({
    code: typeof source.code === 'string' ? source.code : undefined,
    message: typeof source.message === 'string' ? source.message : error instanceof Error ? error.message : String(error),
  });
}

// ---- How the signed-in account is shown ---------------------------------------------------------------------------

export interface AccountIdentity {
  /** How the person signed in this time */
  method: 'email' | 'github';
  /** The email address, or the GitHub name */
  label: string;
  /** True when the one account can be entered both ways (Supabase linked a GitHub and an email sign-in that share an address) */
  alsoLinked: boolean;
  /** When the account was made, as the server wrote it */
  createdAt?: string;
}

interface IdentityLike { provider?: string; last_sign_in_at?: string; identity_data?: Record<string, unknown> | null }
interface UserLike {
  created_at?: string;
  confirmed_at?: string;
  last_sign_in_at?: string;
  email?: string | null;
  app_metadata?: { provider?: string } | null;
  user_metadata?: Record<string, unknown> | null;
  identities?: IdentityLike[] | null;
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

/** How to show a signed-in user: "email" or "GitHub", and which name */
export function describeAccount(user: UserLike): AccountIdentity {
  const identities = user.identities ?? [];
  const recent = [...identities].sort((a, b) => Date.parse(b.last_sign_in_at ?? '') - Date.parse(a.last_sign_in_at ?? '') || 0)[0];
  const provider = recent?.provider ?? user.app_metadata?.provider ?? 'email';
  const alsoLinked = identities.some((i) => i.provider === 'github') && identities.some((i) => i.provider === 'email');
  if (provider === 'github') {
    const data = identities.find((i) => i.provider === 'github')?.identity_data ?? {};
    const name = text(data.user_name) ?? text(data.preferred_username) ?? text(user.user_metadata?.user_name) ?? text(user.user_metadata?.preferred_username) ?? text(user.email) ?? 'GitHub account';
    return { method: 'github', label: name, alsoLinked, createdAt: user.created_at };
  }
  return { method: 'email', label: text(user.email) ?? 'your account', alsoLinked, createdAt: user.created_at };
}

/** A sign-in this soon after the account became usable still counts as the start of a new account */
const NEW_ACCOUNT_MS = 24 * 60 * 60_000;

/**
 * Was this account made (or its email address confirmed) within a day before this sign-in? Both times come from the server, so
 * a wrong clock on this device changes nothing. Missing or unreadable times mean no.
 */
export function isNewAccount(user: UserLike): boolean {
  const usableSince = Date.parse(user.confirmed_at ?? user.created_at ?? '');
  const signedIn = Date.parse(user.last_sign_in_at ?? '');
  return signedIn - usableSince < NEW_ACCOUNT_MS; // false when either is NaN
}

// ---- Password hint ------------------------------------------------------------------------------------------------

export interface PasswordStrength {
  /** 0 = nothing typed or too short, 1 weak ... 4 strong */
  level: 0 | 1 | 2 | 3 | 4;
  label: string;
  hint: string;
}

const COMMON = /^(password|passw0rd|qwerty|letmein|welcome|iloveyou|admin|12345678|123456789|1234567890|00000000|11111111)/i;

/**
 * A hint, not a rule: the only rule is the minimum length. Counts length and variety, and caps well-known weak patterns
 * (one repeated character, a run like 12345678, "password...") at Weak.
 */
export function passwordStrength(password: string): PasswordStrength {
  if (password.length === 0) return { level: 0, label: '', hint: '' };
  if (password.length < PASSWORD_MIN_LENGTH) {
    return { level: 0, label: 'Too short', hint: `Use at least ${PASSWORD_MIN_LENGTH} characters (${PASSWORD_MIN_LENGTH - password.length} more).` };
  }
  const points = [password.length >= 12, /[a-z]/.test(password) && /[A-Z]/.test(password), /\d/.test(password), /[^A-Za-z0-9]/.test(password)].filter(Boolean).length;
  const weakPattern = /^(.)\1+$/.test(password) || COMMON.test(password) || isRun(password);
  const level = (weakPattern ? 1 : Math.min(4, points + 1)) as 1 | 2 | 3 | 4;
  const labels = { 1: 'Weak', 2: 'Fair', 3: 'Good', 4: 'Strong' } as const;
  const hint = level >= 3 ? 'Good. Keep it somewhere safe.' : weakPattern ? 'This is easy to guess. Try a few unrelated words.' : 'A longer password, or one with capitals, digits and symbols, is harder to guess.';
  return { level, label: labels[level], hint };
}

/** "abcdefgh", "12345678", "87654321": every step is +1 or -1 */
function isRun(value: string): boolean {
  const codes = Array.from(value.toLowerCase(), (c) => c.charCodeAt(0));
  const step = codes[1] - codes[0];
  return Math.abs(step) === 1 && codes.every((code, i) => i === 0 || code - codes[i - 1] === step);
}
