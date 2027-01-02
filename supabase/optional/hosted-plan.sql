-- OPTIONAL: a paid plan for syncing. Only for someone who runs a hosted copy of the app and wants to charge for it.
-- Do NOT run this on a server you use for yourself: it makes the sync table refuse every account that has no plan row.
-- Run AFTER supabase/schema.sql, in the Supabase dashboard (SQL Editor). Safe to run again.
--
-- A plan is one row in `sync_plans` per account: `current_period_end` is when the paid time ends. There is no payment
-- provider yet: you add or extend a row yourself (SQL Editor, which runs with full rights), for example
--   insert into public.sync_plans (user_id, current_period_end)
--   values ('<the account id from Authentication > Users>', now() + interval '1 month')
--   on conflict (user_id) do update
--     set current_period_end = greatest(public.sync_plans.current_period_end, now()) + interval '1 month', is_free_month = false;
-- That adds a month to a plan that is still running (one without an end stays that way) and starts a new one after it ended.
-- For someone who paid for a year, write interval '1 year' in both places.
-- To end a plan now, set its date to now(). Do not delete the row: free-first-month.sql would then see an account without a
-- plan and give it a month the next time you run that file.
-- A payment provider's webhook can write the same table later; nothing in the app needs to change.
--
-- What a missing or ended plan means: the account cannot read, save or change snapshots, so nothing syncs. Nothing is
-- deleted, and the person can still delete all their saved data with `delete_own_snapshots()` below. The data comes back when a
-- plan is added again.
-- The app asks `has_sync_plan()` (to show "Syncing needs a plan" instead of a sync error, and to know whether a
-- profile it deleted is really gone from the server), and reads the caller's own row to show the plan and when it ends in the
-- account window. It can never write a plan.

create table if not exists public.sync_plans (
  user_id            uuid        primary key references auth.users (id) on delete cascade,
  current_period_end timestamptz not null,
  updated_at         timestamptz not null default now()
);
-- Only for what the account window calls the plan ("Free month" or "Sync plan"); it decides nothing about syncing. Added
-- separately, so running this file again also adds it to a table made by an earlier version.
alter table public.sync_plans add column if not exists is_free_month boolean not null default false;

alter table public.sync_plans enable row level security;
revoke all on public.sync_plans from anon, authenticated;
grant select on public.sync_plans to authenticated;

drop policy if exists "read own plan" on public.sync_plans;
create policy "read own plan" on public.sync_plans
  for select using (auth.uid() = user_id);

-- True when the caller has a plan that has not ended. SECURITY DEFINER so it works whatever the caller may read; it only
-- ever looks at the caller's own row. The server's own clock decides, not the device's.
create or replace function public.has_sync_plan() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.sync_plans
    where user_id = auth.uid() and current_period_end > now()
  );
$$;
revoke all on function public.has_sync_plan() from public, anon;
grant execute on function public.has_sync_plan() to authenticated;

-- The tables with one row per item (sync_profiles and sync_items) need nothing here: schema.sql looks for a plan by itself as soon
-- as `sync_plans` exists (`sync_allowed()`). The rest is about `user_snapshots`.
-- The same own-rows rules as schema.sql, plus "and has a plan". The delete rule has no plan in it, but Postgres only deletes rows
-- the read rule lets the caller see, so without a plan an ordinary delete removes nothing: `delete_own_snapshots()` does it.
-- Do not loosen the read rule for delete requests: one that fails can show the data in its error text and leave the row in place.
drop policy if exists "read own snapshot"   on public.user_snapshots;
drop policy if exists "insert own snapshot" on public.user_snapshots;
drop policy if exists "update own snapshot" on public.user_snapshots;

create policy "read own snapshot" on public.user_snapshots
  for select using (auth.uid() = user_id and public.has_sync_plan());

create policy "insert own snapshot" on public.user_snapshots
  for insert with check (auth.uid() = user_id and version = 1 and public.has_sync_plan());

create policy "update own snapshot" on public.user_snapshots
  for update using (auth.uid() = user_id and public.has_sync_plan())
  with check (auth.uid() = user_id and public.has_sync_plan());

-- Deletes everything the caller has saved here, with or without a plan. Call it again until it answers 0: when there is a lot it
-- stops after some seconds and keeps what it has done. It answers only how many that were: the profiles saved
-- whole plus the ones with one row per item (one that is saved both ways counts twice). Of the latter a note stays that they were
-- deleted, or a device that still has one would bring it back unasked (see delete_sync_profile in schema.sql).
--
-- Robustness / pitfalls guarded against (it runs with the owner's rights, past the row rules):
-- - Another account's rows: it takes no arguments and only ever uses the caller's own id. Signed-out callers may not run it, and
--   without an id it matches nothing.
-- - Reading without a plan: the answer is a number, and no value of a row is ever converted or returned.
-- - A look-alike table or function: `search_path` is empty and every name is written out in full.
-- - Called twice, also at once, or the answer lost: the second call finds nothing and answers 0. It locks the profiles in a fixed
--   order before it counts them.
-- - More than can be deleted before the server stops a request (8 seconds): it starts no further profile after 3 seconds. The first
--   one is always deleted, so every call gets further.
-- - A profile made by another device at the same moment: it can stay, like one made right afterwards. Calling again deletes it.
create or replace function public.delete_own_snapshots() returns integer
language plpgsql volatile security definer set search_path = '' as $$
declare
  started   timestamptz := clock_timestamp();
  snapshots integer;
  profiles  integer := 0;
  profile   text;
begin
  delete from public.user_snapshots where user_id = auth.uid();
  get diagnostics snapshots = row_count;
  for profile in
    select profile_id from public.sync_profiles where user_id = auth.uid() and deleted_at is null order by profile_id for update
  loop
    perform public.delete_sync_profile(auth.uid(), profile);
    profiles := profiles + 1;
    exit when clock_timestamp() > started + interval '3 seconds';
  end loop;
  return snapshots + profiles;
end $$;
revoke all on function public.delete_own_snapshots() from public, anon;
grant execute on function public.delete_own_snapshots() to authenticated;

-- Running supabase/schema.sql again leaves these three policies alone while `sync_plans` exists, so an upgrade keeps the gate.
-- To go back to free sync for everyone, run this, then supabase/schema.sql (it recreates the plain policies):
--   drop policy "read own snapshot" on public.user_snapshots;
--   drop policy "insert own snapshot" on public.user_snapshots;
--   drop policy "update own snapshot" on public.user_snapshots;
--   drop function if exists public.start_free_month() cascade;  -- only there if you ran free-first-month.sql
--   drop function public.has_sync_plan();
--   drop function public.delete_own_snapshots();
--   drop table public.sync_plans;
