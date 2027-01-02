/// <reference types="vite/client" />

/** Identifies this build; the server's version.json holds the id of the build that is current (see vite.config.ts) */
declare const __BUILD_ID__: string;

/** The version from package.json, set when the app is built (see vite.config.ts) */
declare const __APP_VERSION__: string;

/** When this build was made, in milliseconds since 1970 (see vite.config.ts) */
declare const __BUILD_TIME__: number;

interface ImportMetaEnv {
  /** Cloud sync: the Supabase project address (optional, see README) */
  readonly VITE_SUPABASE_URL?: string;
  /** Cloud sync: the Supabase public "anon" key (optional, see README) */
  readonly VITE_SUPABASE_ANON_KEY?: string;
  /** Sign-in: "true" shows Continue with GitHub (the GitHub provider must be enabled in Supabase, see README) */
  readonly VITE_GITHUB_LOGIN?: string;
  /** Sync: "true" asks for a plan on the built-in server (see README, "Sync plan"); your own server is never asked */
  readonly VITE_SYNC_PLAN_REQUIRED?: string;
  /** Plans page: what the plan costs when it is paid every month: the amount only ("€4"), or one per currency ("EUR 4, USD 4"); without any price none is shown */
  readonly VITE_SYNC_PLAN_PRICE?: string;
  /** Plans page: what a whole year costs when it is paid at once ("€36", or "EUR 36, USD 36"). The page calculates the price per month and the saving. */
  readonly VITE_SYNC_PLAN_YEAR_PRICE?: string;
  /** Plans page: "true" adds "incl. VAT" to both prices, and codes ("EUR") only to the prices in these currencies. Set it only when they really include it. */
  readonly VITE_SYNC_PLAN_VAT_INCLUDED?: string;
  /** Plans page: "true" says that new accounts start with a free month (run free-first-month.sql too, see README) */
  readonly VITE_SYNC_PLAN_FREE_MONTH?: string;
  /** Bug reports: the address of the report Worker (optional, see README) */
  readonly VITE_BUG_REPORT_URL?: string;
  /** Bug reports: the public Turnstile site key of the Worker's bot check (optional, see README) */
  readonly VITE_TURNSTILE_SITE_KEY?: string;
}
