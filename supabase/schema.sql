-- Cloud sync for Macrohard Done (proof of concept).
-- Run once in the Supabase dashboard: SQL Editor > New query > paste > Run.
-- Safe to run again, and it also upgrades the first version of this file (one row per account).
--
-- The table in this first part is from an earlier version of the app, which saved each profile as one text. The app uses the tables
-- further down now ("Sync with one row per item").
--
-- One row per PROFILE (Personal, Work, ...) holds that profile's whole app data as the same JSON text the
-- "Export a backup" button makes. `version` goes up by one every time the data is saved; the app only saves
-- when the version it last saw is still the current one, so two devices can't
-- silently overwrite each other. The profile's name and colour sit in their own columns so a new device can list
-- the account's profiles without downloading their data.

create table if not exists public.user_snapshots (
  user_id            uuid        not null references auth.users (id) on delete cascade,
  profile_id         text        not null default 'default' check (profile_id ~ '^[A-Za-z0-9_-]{1,64}$'),
  profile_name       text        not null default 'Personal' check (char_length(profile_name) between 1 and 60),
  profile_color      text        not null default '#3b82f6' check (profile_color ~ '^#[0-9A-Fa-f]{6}$'),
  profile_updated_at timestamptz not null default now(),
  payload            text        not null check (octet_length(payload) <= 8000000),
  version            bigint      not null default 1 check (version >= 1),
  updated_at         timestamptz not null default now(),
  primary key (user_id, profile_id)
);

-- Upgrade from the first version (a single row per account): existing rows become the profile "default".
alter table public.user_snapshots add column if not exists profile_id text not null default 'default';
alter table public.user_snapshots add column if not exists profile_name text not null default 'Personal';
alter table public.user_snapshots add column if not exists profile_color text not null default '#3b82f6';
alter table public.user_snapshots add column if not exists profile_updated_at timestamptz not null default now();
-- `add column if not exists` can't carry the checks of the create statement above, so a table upgraded from the
-- first version would accept any profile id, name or colour. Add them by name (drop first, so a re-run is safe).
alter table public.user_snapshots drop constraint if exists user_snapshots_profile_id_format;
alter table public.user_snapshots add constraint user_snapshots_profile_id_format check (profile_id ~ '^[A-Za-z0-9_-]{1,64}$');
alter table public.user_snapshots drop constraint if exists user_snapshots_profile_name_length;
alter table public.user_snapshots add constraint user_snapshots_profile_name_length check (char_length(profile_name) between 1 and 60);
alter table public.user_snapshots drop constraint if exists user_snapshots_profile_color_format;
alter table public.user_snapshots add constraint user_snapshots_profile_color_format check (profile_color ~ '^#[0-9A-Fa-f]{6}$');
alter table public.user_snapshots drop constraint if exists user_snapshots_pkey;
alter table public.user_snapshots add primary key (user_id, profile_id);

alter table public.user_snapshots enable row level security;

-- Let signed-in users reach the table at all. Newer Supabase projects no longer grant this automatically, and
-- without it every request fails with "permission denied for table user_snapshots" before the policies below
-- are even checked. Signed-out visitors (anon) get nothing; the policies still limit each user to their own rows.
revoke all on public.user_snapshots from anon;
grant select, insert, update, delete on public.user_snapshots to authenticated;

-- Everyone can only touch their own rows.
-- If supabase/optional/hosted-plan.sql was run (the table `sync_plans` exists), the read, insert and update policies already
-- also ask for a plan: they are left alone here, so running this file again to upgrade never opens a gated server.
do $policies$
begin
  if to_regclass('public.sync_plans') is null then
    drop policy if exists "read own snapshot"   on public.user_snapshots;
    drop policy if exists "insert own snapshot" on public.user_snapshots;
    drop policy if exists "update own snapshot" on public.user_snapshots;

    create policy "read own snapshot" on public.user_snapshots
      for select using (auth.uid() = user_id);

    create policy "insert own snapshot" on public.user_snapshots
      for insert with check (auth.uid() = user_id and version = 1);

    create policy "update own snapshot" on public.user_snapshots
      for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
  end if;
end $policies$;

drop policy if exists "delete own snapshot" on public.user_snapshots;

-- Deleting a profile in the app removes its row.
create policy "delete own snapshot" on public.user_snapshots
  for delete using (auth.uid() = user_id);

-- Saving the data must raise the version by exactly one, whatever the client sends. Changing only the profile's
-- name or colour leaves the version alone. A row can never be moved to another profile or account.
create or replace function public.user_snapshots_bump_version() returns trigger
language plpgsql as $$
begin
  if new.user_id <> old.user_id or new.profile_id <> old.profile_id then
    raise exception 'a snapshot cannot change its owner or profile' using errcode = '42501';
  end if;
  if new.payload is distinct from old.payload or new.version <> old.version then
    if new.version <> old.version + 1 then
      raise exception 'version must increase by exactly 1 (was %, got %)', old.version, new.version
        using errcode = '40001';
    end if;
    new.updated_at := now();
  end if;
  return new;
end $$;

drop trigger if exists user_snapshots_bump_version on public.user_snapshots;
create trigger user_snapshots_bump_version
  before update on public.user_snapshots
  for each row execute function public.user_snapshots_bump_version();

-- ---- Sync with one row per item -------------------------------------------------------------------------------------
-- The app keeps its data here. Earlier versions saved whole profiles in the table above; it is not used any more.
--
-- Every task, list, group, tag and time preset has a row of its own in `sync_items`, so a device sends and receives only what
-- changed. Each profile counts its changes in `seq`. A saved row gets the next number, also when it was there before, so
-- "what is new since number 41" is all rows of the profile with a higher number.
--
-- A device remembers the profile's `generation` and the last number it has. Each time it reads the profile's own row first: only
-- that tells whether the profile was deleted, or started over. Then it reads the items, a page at a time, in the order of `seq`.
-- Changes only go through the functions below, which refuse a save from a device that has not seen the newest
-- number: it reads what is new, joins it with its own changes, and saves again.

create table if not exists public.sync_profiles (
  user_id          uuid        not null references auth.users (id) on delete cascade,
  profile_id       text        not null check (profile_id ~ '^[A-Za-z0-9_-]{1,64}$'),
  name             text        not null check (char_length(name) between 1 and 60),
  color            text        not null check (color ~ '^#[0-9A-Fa-f]{6}$'),
  label_updated_at timestamptz not null, -- when the name or colour was last changed: the newest one wins
  -- A new one means "start over": items are gone that no deletion marker tells about, because the profile was deleted and brought
  -- back. A device with another generation forgets its number.
  generation       uuid        not null default gen_random_uuid(),
  seq              bigint      not null default 0 check (seq >= 0),
  size             bigint      not null default 0 check (size >= 0), -- of all its rows, as save_sync_items counts it
  deleted_at       timestamptz, -- a deleted profile keeps this row, so a device that still has it can't bring it back unasked
  primary key (user_id, profile_id)
);

create table if not exists public.sync_items (
  user_id    uuid        not null,
  profile_id text        not null,
  kind       text        not null check (kind in ('task', 'list', 'group', 'tag', 'preset', 'hidden_preset')),
  item_id    text        not null check (char_length(item_id) between 1 and 200),
  -- The item as JSON text. Text, because jsonb refuses some characters a title can hold. Null: the item was deleted.
  data       text        check (octet_length(data) <= 1000000),
  seq        bigint      not null,
  saved_at   timestamptz not null default now(),
  primary key (user_id, profile_id, kind, item_id),
  unique (user_id, profile_id, seq),
  foreign key (user_id, profile_id) references public.sync_profiles (user_id, profile_id) on delete cascade
);

-- May the caller sync? On a server with plans (optional/hosted-plan.sql) only with one that has not ended, on any other server
-- always. Looked up at every call, so adding or removing plans needs no change here. If the table of plans is there but the
-- function is not, the call fails: nobody gets in by accident.
create or replace function public.sync_allowed() returns boolean
language plpgsql stable security definer set search_path = '' as $$
begin
  if to_regclass('public.sync_plans') is null then
    return true;
  end if;
  return public.has_sync_plan();
end $$;
revoke all on function public.sync_allowed() from public, anon;
grant execute on function public.sync_allowed() to authenticated;

-- Signed-in people read their own rows and write none directly, signed-out visitors get nothing.
alter table public.sync_profiles enable row level security;
alter table public.sync_items    enable row level security;
revoke all on public.sync_profiles, public.sync_items from anon, authenticated;
grant select on public.sync_profiles, public.sync_items to authenticated;

drop policy if exists "read own profiles" on public.sync_profiles;
create policy "read own profiles" on public.sync_profiles
  for select to authenticated using (user_id = (select auth.uid()) and (select public.sync_allowed()));

drop policy if exists "read own items" on public.sync_items;
create policy "read own items" on public.sync_items
  for select to authenticated using (user_id = (select auth.uid()) and (select public.sync_allowed()));

-- Makes a profile, or gives it a newer name and colour. Answers {status, generation, seq, name, color, label_updated_at} with what
-- the server has now, where status is 'saved', or only {status} with 'deleted' or 'no-plan' (then nothing was changed).
--
-- Robustness / pitfalls guarded against (it runs with the owner's rights, past the row rules):
-- - Another account's profile: it only ever uses the caller's own id. p_user_id says whose data is sent, because the app adds the sign-in
--   of the moment to every request: after a change of account in another tab, a save still under way would reach the new account.
-- - Two devices at once: one makes the row and the other finds it. The row is locked before its label is compared.
-- - An older name arriving late: it is ignored, and the answer holds the newer one. Of two with the same time the first stays, or a
--   repeated call would change the name back.
-- - A device whose clock is ahead: a time in the future counts as now, or nobody could change the name until then.
-- - A deleted profile coming back from a device that still has it: answered with 'deleted'. Only p_restore, after the person was
--   asked, brings it back: empty and with a new generation, so every device compares everything again.
-- - Called again after a lost answer: the same label changes nothing, and a restored profile is no longer deleted.
-- - The account itself deleted at the same moment: nothing is saved, and the answer is 'deleted', 'no-plan' or an error.
create or replace function public.save_sync_profile(p_user_id uuid, p_profile_id text, p_name text, p_color text, p_label_updated_at timestamptz, p_restore boolean default false)
returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  caller   uuid := auth.uid();
  label_at timestamptz := case when p_label_updated_at > now() then now() else p_label_updated_at end; -- least() would turn null into now
  profile  public.sync_profiles;
begin
  if caller is null then
    raise exception 'sign in first' using errcode = '42501';
  end if;
  if p_user_id is distinct from caller then
    raise exception 'Another account is signed in now. Reload the page.' using errcode = '42501';
  end if;
  if not public.sync_allowed() then
    return jsonb_build_object('status', 'no-plan');
  end if;
  insert into public.sync_profiles (user_id, profile_id, name, color, label_updated_at)
  values (caller, p_profile_id, p_name, p_color, label_at)
  on conflict (user_id, profile_id) do nothing;
  select * into profile from public.sync_profiles where user_id = caller and profile_id = p_profile_id for update;
  if not found or (profile.deleted_at is not null and p_restore is not true) then
    return jsonb_build_object('status', 'deleted');
  end if;

  if profile.deleted_at is not null then
    update public.sync_profiles set name = p_name, color = p_color, label_updated_at = label_at, generation = gen_random_uuid(), deleted_at = null
    where user_id = caller and profile_id = p_profile_id returning * into profile;
  elsif label_at > profile.label_updated_at then
    update public.sync_profiles set name = p_name, color = p_color, label_updated_at = label_at
    where user_id = caller and profile_id = p_profile_id returning * into profile;
  end if;
  return jsonb_build_object('status', 'saved', 'generation', profile.generation, 'seq', profile.seq,
    'name', profile.name, 'color', profile.color, 'label_updated_at', profile.label_updated_at);
end $$;
revoke all on function public.save_sync_profile(uuid, text, text, text, timestamptz, boolean) from public, anon;
grant execute on function public.save_sync_profile(uuid, text, text, text, timestamptz, boolean) to authenticated;

-- Saves 1 to 1000 changed items of a profile, all or none. p_items is a list of {kind, id, data} with the item as JSON text, or
-- {kind, id, deleted: true}. p_generation and p_base are what the device has seen. Answers {status}:
--   'saved'      with generation and seq. The items got the numbers from p_base + 1 to seq, in the order of the list.
--   'behind'     with generation and seq: there is something the device has not seen. Nothing was saved.
--   'missing'    there is no such profile: save_sync_profile makes it.
--   'deleted'    the profile was deleted on another device.
--   'no-plan'    the account has no plan, or it ended.
--   'item-size'  with kind and id of an item over 1,000,000 bytes.
--   'full'       the profile would be larger than 20,000,000 bytes.
-- Anything else that is wrong with the list is a mistake in the app, and an error.
--
-- Robustness / pitfalls guarded against (it runs with the owner's rights, past the row rules):
-- - Another account's rows: it only ever uses the caller's own id, and p_user_id must be that id too (see save_sync_profile).
-- - Two devices at once: the profile's row is locked before its number is compared, and stays locked until the save is complete.
--   One is saved, the other answers 'behind'.
-- - A reader that misses a row: for the same reason numbers become visible in their order. Whoever sees number 42 can see all
--   lower ones too.
-- - Sent again after a lost answer: the number has moved on, so the answer is 'behind'. The device then reads its own rows back.
-- - Deleting by accident: an item without data is only accepted when it says `deleted`.
-- - An item that no device can read: data that is not JSON is refused. What is in the JSON is up to the app.
-- - Stopped halfway, or one bad item among good ones: it is one transaction, so nothing of it is saved.
-- - Endless data: an item, a list of items and a profile have a largest size. Deletion markers count too. A full profile still
--   accepts what does not make it larger, so a person can always shorten and delete.
create or replace function public.save_sync_items(p_user_id uuid, p_profile_id text, p_generation uuid, p_base bigint, p_items jsonb) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  caller  uuid := auth.uid();
  profile public.sync_profiles;
  item    record;
  amount  integer;
  growth  bigint;
begin
  if caller is null then
    raise exception 'sign in first' using errcode = '42501';
  end if;
  if p_user_id is distinct from caller then
    raise exception 'Another account is signed in now. Reload the page.' using errcode = '42501';
  end if;
  if jsonb_typeof(p_items) is distinct from 'array' then
    raise exception 'the items must be a list' using errcode = '22023';
  end if;
  amount := jsonb_array_length(p_items);
  if amount not between 1 and 1000 then
    raise exception 'between 1 and 1000 items can be saved at once, not %', amount using errcode = '22023';
  end if;
  if not public.sync_allowed() then
    return jsonb_build_object('status', 'no-plan');
  end if;

  select * into profile from public.sync_profiles where user_id = caller and profile_id = p_profile_id for update;
  if not found then
    return jsonb_build_object('status', 'missing');
  end if;
  if profile.deleted_at is not null then
    return jsonb_build_object('status', 'deleted');
  end if;
  if profile.generation is distinct from p_generation or profile.seq is distinct from p_base then
    return jsonb_build_object('status', 'behind', 'generation', profile.generation, 'seq', profile.seq);
  end if;

  for item in select * from jsonb_to_recordset(p_items) as sent (kind text, id text, data text, deleted boolean) loop
    if (item.data is null) is distinct from coalesce(item.deleted, false) then
      raise exception 'an item needs either data or deleted: true' using errcode = '22023';
    end if;
    if octet_length(item.data) > 1000000 then
      return jsonb_build_object('status', 'item-size', 'kind', item.kind, 'id', item.id);
    end if;
    perform item.data::json; -- an error when it is not JSON
  end loop;
  if (select count(*) > count(distinct (sent.kind, sent.id)) from jsonb_to_recordset(p_items) as sent (kind text, id text)) then
    raise exception 'an item can be in the list only once' using errcode = '22023';
  end if;

  -- 100 bytes stand for what a row takes besides its id and data
  select coalesce(sum(100 + octet_length(sent.id) + coalesce(octet_length(sent.data), 0)), 0)
       - coalesce(sum(100 + octet_length(old.item_id) + coalesce(octet_length(old.data), 0)), 0)
  into growth
  from jsonb_to_recordset(p_items) as sent (kind text, id text, data text)
  left join public.sync_items old
    on old.user_id = caller and old.profile_id = p_profile_id and old.kind = sent.kind and old.item_id = sent.id;
  if growth > 0 and profile.size + growth > 20000000 then
    return jsonb_build_object('status', 'full');
  end if;

  insert into public.sync_items (user_id, profile_id, kind, item_id, data, seq)
  select caller, p_profile_id, sent.kind, sent.id, sent.data, profile.seq + sent.place
  from rows from (jsonb_to_recordset(p_items) as (kind text, id text, data text)) with ordinality as sent (kind, id, data, place)
  on conflict (user_id, profile_id, kind, item_id) do update set data = excluded.data, seq = excluded.seq, saved_at = now();

  update public.sync_profiles set seq = profile.seq + amount, size = profile.size + growth
  where user_id = caller and profile_id = p_profile_id;
  return jsonb_build_object('status', 'saved', 'generation', profile.generation, 'seq', profile.seq + amount);
end $$;
revoke all on function public.save_sync_items(uuid, text, uuid, bigint, jsonb) from public, anon;
grant execute on function public.save_sync_items(uuid, text, uuid, bigint, jsonb) to authenticated;

-- Deletes a profile with everything in it, and keeps only a note that it was deleted. Answers 'deleted', or 'missing' when the
-- account has neither such a profile nor a plan.
--
-- Robustness / pitfalls guarded against (it runs with the owner's rights, past the row rules):
-- - Another account's profile: it only ever uses the caller's own id. p_user_id says whose data is sent, because the app adds the sign-in
--   of the moment to every request: after a change of account in another tab, a save still under way would reach the new account.
-- - A plan that ended: what is there can always be deleted, and the answer tells nothing about the content. Only a note about a
--   profile that is not there needs a plan, or accounts without one could store rows.
-- - Another device saving the profile for the first time at the same moment: the note is made also when there is no profile yet, so
--   that device is answered with 'deleted', whichever comes first.
-- - A save at the same moment: both lock the profile's row. A save that comes second answers 'deleted'.
-- - Called twice, or the answer lost: the second call changes nothing and answers the same.
create or replace function public.delete_sync_profile(p_user_id uuid, p_profile_id text) returns text
language plpgsql volatile security definer set search_path = '' as $$
declare
  caller  uuid := auth.uid();
  profile public.sync_profiles;
begin
  if caller is null then
    raise exception 'sign in first' using errcode = '42501';
  end if;
  if p_user_id is distinct from caller then
    raise exception 'Another account is signed in now. Reload the page.' using errcode = '42501';
  end if;
  if public.sync_allowed() then
    insert into public.sync_profiles (user_id, profile_id, name, color, label_updated_at, deleted_at)
    values (caller, p_profile_id, 'Deleted', '#000000', now(), now())
    on conflict (user_id, profile_id) do nothing;
  end if;
  select * into profile from public.sync_profiles where user_id = caller and profile_id = p_profile_id for update;
  if not found then
    return 'missing';
  end if;
  if profile.deleted_at is null then
    delete from public.sync_items where user_id = caller and profile_id = p_profile_id;
    -- The name can be private too
    update public.sync_profiles set name = 'Deleted', color = '#000000', label_updated_at = now(), seq = profile.seq + 1, size = 0, deleted_at = now()
    where user_id = caller and profile_id = p_profile_id;
  end if;
  return 'deleted';
end $$;
revoke all on function public.delete_sync_profile(uuid, text) from public, anon;
grant execute on function public.delete_sync_profile(uuid, text) to authenticated;

-- Tells the account's other devices that a profile changed, through Supabase Realtime on the private channel "sync:<account id>".
-- The message holds only the profile's id and number: a device that hears it reads what is new, under the rules above.
--
-- Robustness / pitfalls guarded against:
-- - A server without Realtime: nothing is sent. A signal that can't be sent: a warning in the log. The save goes through all the same.
--   Signals can get lost anyway, so devices must also look by themselves from time to time.
-- - A signal for a save that did not happen: it is written in the same transaction, and sent only when that is complete.
-- - A flood of signals: a save changes the profile's row once, so it sends one, however many items are in it.
-- - Called by a user: a trigger function can't be called through the REST service, and nobody is granted it.
create or replace function public.signal_sync_change() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if to_regprocedure('realtime.send(jsonb,text,text,boolean)') is not null then
    perform realtime.send(jsonb_build_object('profile', new.profile_id, 'seq', new.seq), 'changed', 'sync:' || new.user_id, true);
  end if;
  return null;
exception when others then
  raise warning 'No sync signal for account %: %', new.user_id, sqlerrm;
  return null;
end $$;
revoke all on function public.signal_sync_change() from public, anon, authenticated;

create or replace trigger signal_sync_change after insert or update on public.sync_profiles
  for each row execute function public.signal_sync_change();

-- Everyone hears only their own account's signals, and nobody can send any. One matching rule is enough to let someone in, so a wide
-- rule of another app on this server would open these channels too. The two restrictive rules must hold besides any other, and say
-- nothing about channels with other names.
do $signals$
begin
  if to_regclass('realtime.messages') is null or to_regprocedure('realtime.topic()') is null then
    raise warning 'Supabase Realtime is not set up here, so devices get no live signals. Run this file again once it is.';
    return;
  end if;
  drop policy if exists "hear own sync signals" on realtime.messages;
  create policy "hear own sync signals" on realtime.messages
    for select to authenticated using (extension = 'broadcast' and (select realtime.topic()) = 'sync:' || (select auth.uid())::text);
  drop policy if exists "nobody else hears sync signals" on realtime.messages;
  create policy "nobody else hears sync signals" on realtime.messages as restrictive
    for select to anon, authenticated
    using (coalesce((select realtime.topic()), '') not like 'sync:%' or (select realtime.topic()) = 'sync:' || (select auth.uid())::text);
  drop policy if exists "nobody sends sync signals" on realtime.messages;
  create policy "nobody sends sync signals" on realtime.messages as restrictive
    for insert to anon, authenticated with check (coalesce((select realtime.topic()), '') not like 'sync:%');
end $signals$;
