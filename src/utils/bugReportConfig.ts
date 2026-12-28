/**
 * Where anonymous bug reports go. Both values are public and given when the app is built (see README, "Bug reports"):
 * the address of the report Worker, and the public key of its Turnstile bot check. Without both, the app cannot send
 * a report by itself and the sheet offers "Copy report" and a link to GitHub instead.
 */

const url = import.meta.env.VITE_BUG_REPORT_URL as string | undefined;
const siteKey = import.meta.env.VITE_TURNSTILE_SITE_KEY as string | undefined;

/** An address that can be used for sending: https only (http is let through for localhost, for testing), else null */
export function usableReportUrl(value: string | undefined): string | null {
  if (!value) return null;
  try {
    const parsed = new URL(value);
    const local = parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1';
    if (parsed.protocol === 'https:' || (parsed.protocol === 'http:' && local)) return parsed.href;
  } catch {
    // not an address
  }
  return null;
}

export const BUG_REPORT_URL: string | null = usableReportUrl(url);
export const TURNSTILE_SITE_KEY: string | null = siteKey?.trim() ? siteKey.trim() : null;

/** True when this copy of the app can send reports by itself */
export const isBugReportConfigured: boolean = BUG_REPORT_URL !== null && TURNSTILE_SITE_KEY !== null;
