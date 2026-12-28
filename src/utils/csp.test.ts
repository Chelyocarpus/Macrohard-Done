import { describe, expect, it } from 'vitest';
import { buildCsp, cspMetaTags, safeOrigin } from './csp.ts';

describe('safeOrigin', () => {
  it('keeps only the origin of an https address', () => {
    expect(safeOrigin('https://abc.supabase.co/rest/v1?x=1')).toBe('https://abc.supabase.co');
  });
  it('allows http only on localhost', () => {
    expect(safeOrigin('http://localhost:8787/report')).toBe('http://localhost:8787');
    expect(safeOrigin('http://example.com')).toBeNull();
  });
  it('drops empty and malformed values', () => {
    expect(safeOrigin(undefined)).toBeNull();
    expect(safeOrigin('')).toBeNull();
    expect(safeOrigin('not a url')).toBeNull();
    expect(safeOrigin('javascript:alert(1)')).toBeNull();
  });
});

describe('buildCsp', () => {
  it('lets a build with no built-in server reach any https address, but keeps everything else locked', () => {
    const csp = buildCsp({});
    expect(csp).toContain("default-src 'none'");
    expect(csp).toContain("connect-src 'self' https://challenges.cloudflare.com https: http://localhost:* http://127.0.0.1:*");
    expect(csp).toContain("img-src 'self' data: blob:");
    expect(csp).toContain("script-src 'self' https://challenges.cloudflare.com");
  });
  const connectSrc = (csp: string) => csp.split('; ').find((d) => d.startsWith('connect-src'));
  it('keeps connect-src exactly narrow when a server is built in, and when the built-in address is a typo', () => {
    expect(connectSrc(buildCsp({ supabaseUrl: 'https://abc.supabase.co', supabaseKey: 'k' }))).toBe("connect-src 'self' https://challenges.cloudflare.com https://abc.supabase.co");
    expect(connectSrc(buildCsp({ supabaseUrl: 'htp://typo', supabaseKey: 'k' }))).toBe("connect-src 'self' https://challenges.cloudflare.com");
  });
  it('opens connect-src when only half of a server is built in, because the app then lets the person enter one', () => {
    expect(connectSrc(buildCsp({ supabaseUrl: 'https://abc.supabase.co' }))).toBe("connect-src 'self' https://challenges.cloudflare.com https://abc.supabase.co https: http://localhost:* http://127.0.0.1:*");
    expect(connectSrc(buildCsp({ supabaseKey: 'k' }))).toContain(' https: ');
  });
  it('adds the configured Supabase and report origins to connect-src', () => {
    const csp = buildCsp({ supabaseUrl: 'https://abc.supabase.co', supabaseKey: 'k', reportUrl: 'https://r.example.workers.dev/path' });
    expect(csp).toContain("connect-src 'self' https://challenges.cloudflare.com https://abc.supabase.co https://r.example.workers.dev;");
  });
  it('cannot be widened by a hostile value', () => {
    const csp = buildCsp({ supabaseUrl: "https://x.example; script-src *", reportUrl: 'ftp://evil.example' });
    expect(csp).not.toContain('evil');
    expect(csp).not.toContain('script-src *');
  });
  it('never allows unsafe-eval or inline scripts', () => {
    const scriptSrc = buildCsp({}).split('; ').find((d) => d.startsWith('script-src')) ?? '';
    expect(scriptSrc).not.toContain('unsafe');
  });
});

describe('cspMetaTags', () => {
  it('writes the policy and a no-referrer policy as meta tags', () => {
    const tags = cspMetaTags({});
    expect(tags).toContain('http-equiv="Content-Security-Policy"');
    expect(tags).toContain('name="referrer" content="no-referrer"');
  });
});

describe('cspMetaTags escaping', () => {
  it('keeps entity text in an address from turning into a directive', () => {
    const tags = cspMetaTags({ supabaseUrl: 'https://a&semi;b.example' });
    expect(tags).not.toMatch(/&semi;/);
    expect(tags).toContain('&amp;');
  });
  it('allows Turnstile in connect-src', () => {
    expect(buildCsp({})).toContain("connect-src 'self' https://challenges.cloudflare.com");
  });
});
