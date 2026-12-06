/**
 * The Content-Security-Policy written into the production index.html (see vite.config.ts).
 *
 * GitHub Pages can't send response headers, so the policy travels as a <meta http-equiv> tag. A meta policy can't set
 * `frame-ancestors`, `report-uri` or `sandbox`; those need real headers if the app moves to a host that offers them.
 *
 * Robustness / pitfalls guarded against:
 * - A malformed or non-https address in an environment variable is dropped, so a typo can't widen the policy
 *   (http is allowed only for localhost, matching src/utils/bugReportConfig.ts).
 * - Only the origin (scheme, host, port) of an address is used, never its path or query, and a value containing `;`, a
 *   quote or whitespace can't add a directive: the origin comes from `new URL(...).origin`, not from the raw text.
 * - Nothing is allowed that the app does not use: no `unsafe-eval`, no inline scripts, no other script hosts.
 *   `style-src` keeps `'unsafe-inline'` because React sets `style` attributes (colours, sizes); scripts stay locked.
 */

/** The origin of an https address (or an http one on localhost), else null */
export function safeOrigin(value: string | undefined): string | null {
  if (!value) return null;
  try {
    const parsed = new URL(value.trim());
    const local = parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1';
    if (parsed.protocol === 'https:' || (parsed.protocol === 'http:' && local)) return parsed.origin;
  } catch {
    // not an address
  }
  return null;
}

export const TURNSTILE_ORIGIN = 'https://challenges.cloudflare.com';

/** The policy text for a build. `supabaseUrl` and `reportUrl` are the optional VITE_ values. */
export function buildCsp(options: { supabaseUrl?: string; reportUrl?: string }): string {
  const connect = ["'self'"];
  for (const value of [options.supabaseUrl, options.reportUrl]) {
    const origin = safeOrigin(value);
    if (origin && !connect.includes(origin)) connect.push(origin);
  }
  const directives: Record<string, string[]> = {
    'default-src': ["'none'"],
    'script-src': ["'self'", TURNSTILE_ORIGIN],
    'style-src': ["'self'", "'unsafe-inline'"],
    'img-src': ["'self'", 'data:', 'blob:'],
    'font-src': ["'self'"],
    'connect-src': connect,
    'frame-src': [TURNSTILE_ORIGIN],
    'manifest-src': ["'self'"],
    'worker-src': ["'self'"],
    'object-src': ["'none'"],
    'base-uri': ["'self'"],
    'form-action': ["'self'"],
  };
  return Object.entries(directives).map(([name, sources]) => `${name} ${sources.join(' ')}`).join('; ');
}

/** The meta tags to put into <head>: the policy, and a referrer policy that keeps addresses (task ids) out of other sites' logs */
export function cspMetaTags(options: { supabaseUrl?: string; reportUrl?: string }): string {
  const policy = buildCsp(options).replace(/"/g, '&quot;');
  return `<meta http-equiv="Content-Security-Policy" content="${policy}" />\n    <meta name="referrer" content="no-referrer" />`;
}
