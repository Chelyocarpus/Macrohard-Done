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
 * - The policy is HTML-escaped before it goes into the meta tag, so an address that carries entity text (`&semi;`) can't add a directive.
 * - A build WITHOUT a built-in Supabase address AND key (release zip, Docker image, deploy buttons, or only one of the two
 *   set) allows `https:` and localhost in connect-src, so a self-hoster can type their own server into Settings. A build
 *   with both set stays narrow, even when the address is a typo. Page scripts stay locked to the app, so this does not let injected code run.
 * - Nothing is allowed that the app does not use (images from other sites are blocked on purpose: a note can't call out to a tracking address): no `unsafe-eval`, no inline scripts, no other script hosts.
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
export function buildCsp(options: { supabaseUrl?: string; supabaseKey?: string; reportUrl?: string }): string {
  // Turnstile is listed here as well: Cloudflare's setup guide asks for it in script-src, frame-src and connect-src
  const connect = ["'self'", TURNSTILE_ORIGIN];
  const builtInOrigin = safeOrigin(options.supabaseUrl);
  if (builtInOrigin) connect.push(builtInOrigin);
  // The same test as the app's (`canChooseSyncServer`): with the address AND the key built in, the server is fixed.
  // Anything less lets the person enter their own under Settings > Account, which can be any https address (or a
  // local one), so the page must be allowed to reach it. Scripts, images and frames stay as locked as before.
  if (!(options.supabaseUrl?.trim() && options.supabaseKey?.trim())) connect.push('https:', 'http://localhost:*', 'http://127.0.0.1:*');
  const report = safeOrigin(options.reportUrl);
  if (report && !connect.includes(report)) connect.push(report);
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

/** Text made safe for a double-quoted HTML attribute. `&` goes first, so an entity typed into an address (`&semi;`) stays text and can't turn into a `;` that starts a directive. */
function escapeAttribute(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** The meta tags to put into <head>: the policy, and a referrer policy that keeps addresses (task ids) out of other sites' logs */
export function cspMetaTags(options: { supabaseUrl?: string; supabaseKey?: string; reportUrl?: string }): string {
  const policy = escapeAttribute(buildCsp(options));
  return `<meta http-equiv="Content-Security-Policy" content="${policy}" />\n    <meta name="referrer" content="no-referrer" />`;
}
