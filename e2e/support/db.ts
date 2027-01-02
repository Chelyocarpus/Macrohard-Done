import { execFile, execFileSync } from 'node:child_process';

/**
 * Runs SQL in the test database with full rights, like the SQL Editor in the Supabase dashboard. Returns the plain rows.
 * `supabase_admin` may also change what belongs to Supabase itself, such as Realtime.
 */
export function sql(text: string, role: 'postgres' | 'supabase_admin' = 'postgres'): string {
  return execFileSync('docker', ['exec', '-i', 'supabase_db_macrohard-done-e2e', 'psql', '-U', role, '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-qAt', '-1'], { input: text, encoding: 'utf8', timeout: 20_000 }).trim();
}

/** Runs SQL next to what the test does, for example to hold a lock. Ends when the SQL ends. */
export const sqlMeanwhile = (text: string): Promise<void> => new Promise((resolve, reject) => {
  const child = execFile('docker', ['exec', '-i', 'supabase_db_macrohard-done-e2e', 'psql', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-qAt', '-1'], { timeout: 20_000 }, (error) => (error ? reject(error) : resolve()));
  child.stdin?.end(text);
});

const text = (value: string) => `'${value.replace(/'/g, "''")}'`;
const userOf = (email: string) => `(select id from auth.users where email = ${text(email)})`;

/** What the server holds for an account: all its items, one per line as JSON, or '' when there are none */
export const savedData = (email: string): string => sql(`select data from public.sync_items where user_id = ${userOf(email)} and data is not null order by profile_id, seq`);
/** How many changes the server took for each profile of an account, or '' when it has none: 0 for one that is there and empty */
export const savedChanges = (email: string): string => sql(`select seq from public.sync_profiles where user_id = ${userOf(email)} order by profile_id`);
/** The names of an account's profiles that are not deleted */
export const savedProfiles = (email: string): string => sql(`select string_agg(name, ',' order by name) from public.sync_profiles where user_id = ${userOf(email)} and deleted_at is null`);
/** Where an account's first profile stands, as the functions of the server want to hear it */
export function savedPoint(email: string): { p_generation: string; p_seq: number } {
  const [generation, seq] = sql(`select generation, seq from public.sync_profiles where user_id = ${userOf(email)} and profile_id = 'default'`).split('|');
  return { p_generation: generation, p_seq: Number(seq) };
}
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
