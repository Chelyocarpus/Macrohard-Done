import { execFileSync } from 'node:child_process';

/**
 * Runs SQL in the test database with full rights, like the SQL Editor in the Supabase dashboard. Returns the plain rows.
 * `supabase_admin` may also change what belongs to Supabase itself, such as Realtime.
 */
export function sql(text: string, role: 'postgres' | 'supabase_admin' = 'postgres'): string {
  return execFileSync('docker', ['exec', '-i', 'supabase_db_macrohard-done-e2e', 'psql', '-U', role, '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-qAt', '-1'], { input: text, encoding: 'utf8', timeout: 20_000 }).trim();
}

const text = (value: string) => `'${value.replace(/'/g, "''")}'`;
const userOf = (email: string) => `(select id from auth.users where email = ${text(email)})`;

/** What the server holds for an account: its saved data as one text, or '' when there is none */
export const savedData = (email: string): string => sql(`select payload from public.user_snapshots where user_id = ${userOf(email)}`);
export const savedVersion = (email: string): string => sql(`select version from public.user_snapshots where user_id = ${userOf(email)}`);
export const sessions = (email: string): number => Number(sql(`select count(*) from auth.sessions where user_id = ${userOf(email)}`));
/** The ways into an account, such as "email" or "email,github" */
export const waysIn = (email: string): string => sql(`select string_agg(provider, ',' order by provider) from auth.identities where user_id = ${userOf(email)}`);
export const accounts = (email: string): number => Number(sql(`select count(*) from auth.users where email = ${text(email)}`));

/** The reminders the server would send for an account, one per line: title, text and time of day in Berlin (the tests' time zone) */
export const comingReminders = (email: string): string => sql(`select title, body, to_char(remind_at at time zone 'Europe/Berlin', 'HH24:MI') from public.push_reminders where user_id = ${userOf(email)} order by remind_at`);

/** Sets when an account's plan ends, counted from now. A negative interval ends it. */
export function setPlan(email: string, interval: string): void {
  sql(`insert into public.sync_plans (user_id, current_period_end) values (${userOf(email)}, now() + interval ${text(interval)})
    on conflict (user_id) do update set current_period_end = excluded.current_period_end`);
}
