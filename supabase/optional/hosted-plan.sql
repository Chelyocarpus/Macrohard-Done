-- OPTIONAL: a monthly plan for syncing. Only for someone who runs a hosted copy of the app and wants to charge for it.
-- Do NOT run this on a server you use for yourself: it makes the sync table refuse every account that has no plan row.
-- Run AFTER supabase/schema.sql, in the Supabase dashboard (SQL Editor). Safe to run again.
--
-- A plan is one row in `sync_plans` per account: `current_period_end` is when the paid month ends. There is no payment
-- provider yet: you add or extend a row yourself (SQL Editor, which runs with full rights), for example
--   insert into public.sync_plans (user_id, current_period_end)
--   values ('<the account id from Authentication > Users>', now() + interval '1 month')
--   on conflict (user_id) do update set current_period_end = excluded.current_period_end;
-- A payment provider's webhook can write the same table later; nothing in the app needs to change.
--
-- What a missing or ended plan means: the account cannot read, save or change snapshots, so nothing syncs. Nothing is
-- deleted, and the person can still delete their own rows. The data comes back when a plan is added again.
-- The app only asks `has_sync_plan()` (to show "Syncing needs a monthly plan" instead of a sync error); it can never write a plan.

create table if not exists public.sync_plans (
  user_id            uuid        primary key references auth.users (id) on delete cascade,
  current_period_end timestamptz not null,
  updated_at         timestamptz not null default now()
);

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

-- The same own-rows rules as schema.sql, plus "and has a plan". Delete stays plan-free.
-- Postgres only deletes rows the read rule lets the caller see, so the read rule also lets a DELETE request find the caller's
-- own rows. The REST service sets `request.method` itself for every request; a caller can't choose it. The answer to a delete
-- request can hold the rows it removed, with their data. They are gone from the server then, so this is a last copy, not a way to
-- sync: reading without deleting, saving and changing still need a plan.
drop policy if exists "read own snapshot"   on public.user_snapshots;
drop policy if exists "insert own snapshot" on public.user_snapshots;
drop policy if exists "update own snapshot" on public.user_snapshots;

create policy "read own snapshot" on public.user_snapshots
  for select using (auth.uid() = user_id and (public.has_sync_plan() or current_setting('request.method', true) = 'DELETE'));

create policy "insert own snapshot" on public.user_snapshots
  for insert with check (auth.uid() = user_id and version = 1 and public.has_sync_plan());

create policy "update own snapshot" on public.user_snapshots
  for update using (auth.uid() = user_id and public.has_sync_plan())
  with check (auth.uid() = user_id and public.has_sync_plan());

-- Running supabase/schema.sql again leaves these three policies alone while `sync_plans` exists, so an upgrade keeps the gate.
-- To go back to free sync for everyone, run this, then supabase/schema.sql (it recreates the plain policies):
--   drop policy "read own snapshot" on public.user_snapshots;
--   drop policy "insert own snapshot" on public.user_snapshots;
--   drop policy "update own snapshot" on public.user_snapshots;
--   drop function public.has_sync_plan();
--   drop table public.sync_plans;
