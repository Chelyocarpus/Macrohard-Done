import { describe, expect, it } from 'vitest';
import {
  buildRedirectUrl, cleanAuthAddress, describeAccount, mapAuthError, mapSignInError, parseGitHubFlag, passwordStrength, readAuthReturn, returnAddress,
  CANCELLED_MESSAGE, OFFLINE_MESSAGE, STALE_LINK_MESSAGE,
} from './authFlow.ts';

describe('parseGitHubFlag', () => {
  it('is on only for "true"', () => {
    expect(parseGitHubFlag('true')).toBe(true);
    expect(parseGitHubFlag(' TRUE ')).toBe(true);
    for (const off of [undefined, '', 'false', '1', 'yes', 'tru', 'on']) expect(parseGitHubFlag(off)).toBe(false);
  });
});

describe('buildRedirectUrl', () => {
  it('keeps the base path at a domain root and in a GitHub Pages subfolder', () => {
    expect(buildRedirectUrl('https://done.example.com/')).toBe('https://done.example.com/');
    expect(buildRedirectUrl('https://me.github.io/macrohard-done/')).toBe('https://me.github.io/macrohard-done/');
    expect(buildRedirectUrl('http://localhost:5173/')).toBe('http://localhost:5173/');
  });
  it('drops the hash route, the query and index.html', () => {
    expect(buildRedirectUrl('https://me.github.io/app/#/list/abc?x=1')).toBe('https://me.github.io/app/');
    expect(buildRedirectUrl('https://me.github.io/app/?code=old&sb_flow_id=1')).toBe('https://me.github.io/app/');
    expect(buildRedirectUrl('https://me.github.io/app/index.html#/settings')).toBe('https://me.github.io/app/');
  });
  it('never includes a password in the address, and refuses non-web addresses', () => {
    expect(buildRedirectUrl('https://user:secret@done.example.com/x/')).toBe('https://done.example.com/x/');
    expect(buildRedirectUrl('file:///C:/app/index.html')).toBeNull();
    expect(buildRedirectUrl('not an address')).toBeNull();
  });
});

describe('returnAddress', () => {
  const app = 'https://x.io/app/';

  it('puts the place after a code, and leaves the code for the client', () => {
    expect(returnAddress(`${app}?code=abc`, 'code', '#/settings')).toBe(`${app}?code=abc#/settings`);
    expect(returnAddress(`${app}?code=abc#`, 'code', '#/settings')).toBe(`${app}?code=abc#/settings`);
  });

  it('replaces an error, which Supabase writes before and after the #, and keeps other values', () => {
    const error = 'error=access_denied&error_code=x&error_description=denied';
    expect(returnAddress(`${app}?${error}#${error}&sb=`, 'error', '#/list/a')).toBe(`${app}#/list/a`);
    expect(returnAddress(`${app}?keep=1&${error}`, 'error', '#/list/a')).toBe(`${app}?keep=1#/list/a`);
    expect(returnAddress(`${app}#${error}`, 'error', '#/list/a')).toBe(`${app}#/list/a`);
  });

  it('leaves the address alone without a return or a kept place, and never replaces tokens or another place', () => {
    expect(returnAddress(app, 'none', '#/settings')).toBeNull();
    expect(returnAddress(`${app}?code=abc`, 'code', null)).toBeNull();
    expect(returnAddress(`${app}#access_token=abc`, 'code', '#/settings')).toBeNull();
    expect(returnAddress(`${app}?error=x#/search`, 'error', '#/settings')).toBeNull();
  });
});

describe('readAuthReturn / cleanAuthAddress', () => {
  it('sees nothing in an ordinary address, including a hash route', () => {
    expect(readAuthReturn('https://x.io/app/#/list/1').kind).toBe('none');
    expect(cleanAuthAddress('https://x.io/app/#/list/1')).toBeNull();
    expect(cleanAuthAddress('https://x.io/app/?keep=1#/search')).toBeNull();
  });
  it('sees a one-time code and removes only the sign-in values', () => {
    const href = 'https://x.io/app/?code=abc&sb_flow_id=9&keep=1#/my-day';
    expect(readAuthReturn(href).kind).toBe('code');
    expect(cleanAuthAddress(href)).toBe('https://x.io/app/?keep=1#/my-day');
  });
  it('sees an error in the query and in the hash, with a plain message, and removes both', () => {
    const query = 'https://x.io/app/?error=access_denied&error_code=oauth_denied&error_description=User+denied+access';
    expect(readAuthReturn(query)).toEqual({ kind: 'error', message: CANCELLED_MESSAGE });
    expect(cleanAuthAddress(query)).toBe('https://x.io/app/');
    const hash = 'https://x.io/app/#error=server_error&error_code=unexpected_failure&error_description=boom';
    expect(readAuthReturn(hash).kind).toBe('error');
    expect(cleanAuthAddress(hash)).toBe('https://x.io/app/');
  });
  it('removes tokens left in the hash (they must never stay in the address bar)', () => {
    const href = 'https://x.io/app/#access_token=t&refresh_token=r&expires_in=3600&token_type=bearer';
    expect(readAuthReturn(href).kind).toBe('code');
    expect(cleanAuthAddress(href)).toBe('https://x.io/app/');
  });
  it('does not throw on a broken address', () => {
    expect(readAuthReturn('::').kind).toBe('none');
    expect(cleanAuthAddress('::')).toBeNull();
  });
});

describe('error messages', () => {
  it('turns known codes into plain sentences', () => {
    expect(mapAuthError({ code: 'bad_oauth_state' })).toBe(STALE_LINK_MESSAGE);
    expect(mapAuthError({ code: 'flow_state_expired' })).toBe(STALE_LINK_MESSAGE);
    expect(mapAuthError({ message: 'PKCE code verifier not found in storage' })).toBe(STALE_LINK_MESSAGE);
    expect(mapAuthError({ error: 'access_denied' })).toBe(CANCELLED_MESSAGE);
    expect(mapAuthError({ code: 'provider_disabled' })).toMatch(/not turned on/);
    expect(mapAuthError({ code: 'provider_email_needs_verification' })).toMatch(/not verified/);
  });
  it('never shows raw text for an unknown error', () => {
    const message = mapAuthError({ code: 'weird', description: 'SQLSTATE 42P01 relation missing' });
    expect(message).not.toMatch(/SQLSTATE/);
    expect(message).toMatch(/did not work/);
  });
  it('calls a lost connection a lost connection', () => {
    expect(mapSignInError(new TypeError('Failed to fetch'), true)).toBe(OFFLINE_MESSAGE);
    expect(mapSignInError(new Error('anything'), false)).toBe(OFFLINE_MESSAGE);
    expect(mapSignInError({ message: 'Request timed out' }, true)).toBe(OFFLINE_MESSAGE);
  });
});

describe('describeAccount', () => {
  it('shows an email account by its address', () => {
    expect(describeAccount({ email: 'a@b.co', app_metadata: { provider: 'email' }, identities: [{ provider: 'email', last_sign_in_at: '2026-01-01' }] }))
      .toEqual({ method: 'email', label: 'a@b.co', alsoLinked: false });
  });
  it('shows a GitHub account by its GitHub name', () => {
    expect(describeAccount({ email: 'a@b.co', app_metadata: { provider: 'github' }, identities: [{ provider: 'github', identity_data: { user_name: 'octo' } }] }))
      .toEqual({ method: 'github', label: 'octo', alsoLinked: false });
  });
  it('falls back to the email, then a generic name, for a GitHub user without a name', () => {
    expect(describeAccount({ email: 'a@b.co', app_metadata: { provider: 'github' }, identities: [{ provider: 'github' }] }).label).toBe('a@b.co');
    expect(describeAccount({ app_metadata: { provider: 'github' }, identities: [{ provider: 'github' }] }).label).toBe('GitHub account');
  });
  it('reports a linked account and uses the most recent way in', () => {
    const user = {
      email: 'a@b.co',
      identities: [
        { provider: 'email', last_sign_in_at: '2026-01-01T00:00:00Z' },
        { provider: 'github', last_sign_in_at: '2026-02-01T00:00:00Z', identity_data: { user_name: 'octo' } },
      ],
    };
    expect(describeAccount(user)).toEqual({ method: 'github', label: 'octo', alsoLinked: true });
  });
  it('copes with a user that has no identities list', () => {
    expect(describeAccount({ email: 'a@b.co' })).toEqual({ method: 'email', label: 'a@b.co', alsoLinked: false });
  });
});

describe('passwordStrength', () => {
  it('says nothing for an empty field and "too short" under 8 characters', () => {
    expect(passwordStrength('').label).toBe('');
    expect(passwordStrength('abc1234')).toMatchObject({ level: 0, label: 'Too short' });
    expect(passwordStrength('abc1234').hint).toMatch(/1 more/);
  });
  it('rates by length and variety, and 8 characters is enough to be allowed', () => {
    expect(passwordStrength('qzxvbmkd').level).toBe(1);
    expect(passwordStrength('qzxvbmkd1').level).toBe(2);
    expect(passwordStrength('qzxvBmkd1').level).toBe(3);
    expect(passwordStrength('qzxvBmkd1!zz').level).toBe(4);
  });
  it('holds well-known weak passwords at Weak', () => {
    for (const weak of ['password1!', '12345678', 'aaaaaaaa', 'abcdefgh', '87654321', 'Qwerty123!']) expect(passwordStrength(weak).level).toBe(1);
  });
});
