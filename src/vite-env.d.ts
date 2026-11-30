/// <reference types="vite/client" />

/** Identifies this build; the server's version.json holds the id of the build that is current (see vite.config.ts) */
declare const __BUILD_ID__: string;

interface ImportMetaEnv {
  /** Cloud sync: the Supabase project address (optional, see README) */
  readonly VITE_SUPABASE_URL?: string;
  /** Cloud sync: the Supabase public "anon" key (optional, see README) */
  readonly VITE_SUPABASE_ANON_KEY?: string;
}
