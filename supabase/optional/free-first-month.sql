-- OPTIONAL: every new account gets a free month of the sync plan, starting the moment it signs up.
-- Only for a server with plans. Run AFTER hosted-plan.sql, in the Supabase dashboard (SQL Editor). Safe to run again.
--
-- A plan that never ends, for example for yourself (use the email of an account that exists; it answers with one row):
--   insert into public.sync_plans (user_id, current_period_end)
--   select id, 'infinity' from auth.users where email = 'you@example.com'
--   on conflict (user_id) do update set current_period_end = excluded.current_period_end, is_free_month = false
--   returning user_id, current_period_end;
--
-- One month per account, not per person: someone who signs up again with another email address gets another month.
-- It starts at the sign-up, also when the email address is confirmed later.

-- Marks a plan as the free month, so the account window can say so. hosted-plan.sql adds it too; it is repeated here because the
-- trigger below fills it in: without the column every new account would be made without its month.
alter table public.sync_plans add column if not exists is_free_month boolean not null default false;

-- Gives a new account its month. Runs inside the sign-up itself, by email or through GitHub.
--
-- Robustness / pitfalls guarded against:
-- - A sign-up that fails because of the plan (the table is gone, or anything else goes wrong): the error is caught and logged as a
--   warning, and the account is made without a plan. You can add the plan by hand; a person who can't sign up is lost.
-- - A plan that is already there: it is never changed, neither shortened nor renewed.
-- - A second month by signing in again: it runs only when an account is made.
-- - A look-alike table or function: `search_path` is empty and every name is written out in full.
-- - Called by a user: a trigger function can't be called through the REST service, and nobody is granted it.
create or replace function public.start_free_month() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.sync_plans (user_id, current_period_end, is_free_month)
  values (new.id, now() + interval '1 month', true)
  on conflict (user_id) do nothing;
  return new;
exception when others then
  raise warning 'No free month for account %: %', new.id, sqlerrm;
  return new;
end $$;
revoke all on function public.start_free_month() from public, anon, authenticated;

-- "or replace", not "drop" and "create": running this file again leaves no moment in which a new account gets no month
create or replace trigger start_free_month after insert on auth.users
  for each row execute function public.start_free_month();

-- Accounts from before this file: their month starts now. One that has a plan, or had one that ended, keeps it as it is. (An
-- account whose row you deleted counts as one without a plan. To end a plan, set its date to now() instead.)
insert into public.sync_plans (user_id, current_period_end, is_free_month)
select id, now() + interval '1 month', true from auth.users
on conflict (user_id) do nothing;

-- To stop giving new accounts a month (the plans already given stay):
--   drop function public.start_free_month() cascade;
