-- OPTIONAL: reminders that reach a device while the app is closed (push notifications).
-- Run AFTER supabase/schema.sql, in the Supabase dashboard (SQL Editor). Safe to run again. The order with hosted-plan.sql does
-- not matter: whether a plan is needed is looked up each time (see push_allowed below).
-- This file is one part of the setup. The README ("Reminders when the app is closed") has the others: the keys, the function
-- supabase/functions/send-reminders and the schedule that calls it every minute.
--
-- How it works: a signed-in device registers its push address. After each sync the app saves the times of the coming reminders,
-- worked out on the device, because "1 day before 15:00" depends on its time zone. Every minute the function claims what is due,
-- one delivery per reminder and device, and sends it.
--
-- Nobody can reach these tables directly, not even their own rows: everything goes through the functions below.

-- The public half of the server's push key. The app needs it to register a device. The private half is a secret of the function.
create table if not exists public.push_settings (
  only_row         boolean primary key default true check (only_row),
  vapid_public_key text    not null check (vapid_public_key ~ '^[A-Za-z0-9_-]{87}$')
);

-- A browser that wants reminders. The address is given out by the browser's own push service, and the server sends requests to it,
-- so only the known services are accepted: any other address could point the server at something it should not reach.
-- `session_id` is the sign-in it was registered with (auth.sessions). No foreign key: that table belongs to Supabase Auth.
create table if not exists public.push_devices (
  id         uuid        primary key default gen_random_uuid(),
  user_id    uuid        not null references auth.users (id) on delete cascade,
  session_id uuid        not null,
  endpoint   text        not null unique,
  p256dh     text        not null,
  auth       text        not null,
  created_at timestamptz not null default now(),
  seen_at    timestamptz not null default now()
);
alter table public.push_devices drop constraint if exists push_devices_endpoint_known;
alter table public.push_devices add constraint push_devices_endpoint_known check (
  char_length(endpoint) <= 2000
  and endpoint ~ '^https://(fcm\.googleapis\.com|([a-z0-9-]+\.)*push\.services\.mozilla\.com|([a-z0-9-]+\.)*push\.apple\.com|([a-z0-9-]+\.)*notify\.windows\.com)/[^\s]+$'
);
alter table public.push_devices drop constraint if exists push_devices_keys_format;
alter table public.push_devices add constraint push_devices_keys_format check (p256dh ~ '^[A-Za-z0-9_-]{87}$' and auth ~ '^[A-Za-z0-9_-]{22}$');
create index if not exists push_devices_user on public.push_devices (user_id);

-- The coming reminders of each profile, as the last device to sync worked them out. `body` is the line under the title, written by
-- the app in the person's own date format.
create table if not exists public.push_reminders (
  user_id    uuid        not null references auth.users (id) on delete cascade,
  profile_id text        not null check (profile_id ~ '^[A-Za-z0-9_-]{1,64}$'),
  task_id    text        not null check (char_length(task_id) between 1 and 100),
  remind_at  timestamptz not null,
  title      text        not null check (char_length(title) between 1 and 200),
  body       text        not null check (char_length(body) <= 200),
  primary key (user_id, profile_id, task_id)
);
create index if not exists push_reminders_due on public.push_reminders (remind_at);

-- One row per reminder time and device, made when the function claims it. It is what stops a reminder being sent twice.
create table if not exists public.push_deliveries (
  id          uuid        primary key default gen_random_uuid(),
  device_id   uuid        not null references public.push_devices (id) on delete cascade,
  profile_id  text        not null,
  task_id     text        not null,
  remind_at   timestamptz not null,
  attempts    integer     not null default 1,
  claimed_at  timestamptz not null default now(),
  finished_at timestamptz,
  unique (device_id, profile_id, task_id, remind_at)
);
create index if not exists push_deliveries_age on public.push_deliveries (remind_at);

alter table public.push_settings   enable row level security;
alter table public.push_devices    enable row level security;
alter table public.push_reminders  enable row level security;
alter table public.push_deliveries enable row level security;
revoke all on public.push_settings, public.push_devices, public.push_reminders, public.push_deliveries from anon, authenticated;

-- May this account use push reminders? On a server with plans (hosted-plan.sql) only with one that has not ended, on any other
-- server always. The table is looked for at every call, so adding plans later needs no change here.
create or replace function public.push_allowed(p_user uuid) returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare
  allowed boolean;
begin
  if to_regclass('public.sync_plans') is null then
    return true;
  end if;
  execute 'select exists (select 1 from public.sync_plans where user_id = $1 and current_period_end > now())' into allowed using p_user;
  return allowed;
end $$;
revoke all on function public.push_allowed(uuid) from public, anon, authenticated;

-- The key the app registers a device with, or null when the setup is not finished.
create or replace function public.push_server_key() returns text
language sql stable security definer set search_path = '' as $$
  select vapid_public_key from public.push_settings;
$$;
revoke all on function public.push_server_key() from public, anon;
grant execute on function public.push_server_key() to authenticated;

-- Registers the caller's browser for push reminders. Answers 'ok' or 'no-plan'.
--
-- Robustness / pitfalls guarded against:
-- - Another account's device: the owner is always the caller. A browser has one address, so when a second person signs in on it the
--   row moves to them, and the first person's reminders no longer appear there. What was delivered to the first person is forgotten
--   with the old row, so the same task and time (one backup restored in both accounts) still reminds the second.
-- - Registered again (every start of the app does): the same row is updated, so nothing is sent twice. Only a new owner starts the
--   clock again, so nobody is sent reminders from before the device was theirs.
-- - Endless devices: an account keeps the 10 seen last. The account is locked first, so two calls at once can't both add one.
-- - An address outside the known push services, or a damaged key: refused by the checks on the table.
-- - A sign-in that ends later, also from another device: the row names the sign-in, and claim_push_deliveries drops it with it.
-- - A sign-in that has ended already (its access token works for up to an hour more): refused. The sign-in is locked until the end, so
--   it can't end halfway.
create or replace function public.register_push_device(p_endpoint text, p_p256dh text, p_auth text) returns text
language plpgsql volatile security definer set search_path = '' as $$
declare
  caller uuid := auth.uid();
  caller_session uuid := (auth.jwt() ->> 'session_id')::uuid;
begin
  if caller is null or caller_session is null then
    raise exception 'sign in first' using errcode = '42501';
  end if;
  perform 1 from auth.sessions where id = caller_session and user_id = caller and (not_after is null or not_after > now()) for key share;
  if not found then
    raise exception 'sign in again' using errcode = '42501';
  end if;
  if not public.push_allowed(caller) then
    return 'no-plan';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('push_devices:' || caller::text, 0));
  delete from public.push_devices where endpoint = p_endpoint and user_id <> caller;
  insert into public.push_devices as device (user_id, session_id, endpoint, p256dh, auth)
  values (caller, caller_session, p_endpoint, p_p256dh, p_auth)
  on conflict (endpoint) do update set
    created_at = case when device.user_id = excluded.user_id then device.created_at else now() end,
    user_id = excluded.user_id, session_id = excluded.session_id, p256dh = excluded.p256dh, auth = excluded.auth, seen_at = now();
  delete from public.push_devices where id in (
    select id from public.push_devices where user_id = caller order by seen_at desc, (endpoint = p_endpoint) desc offset 10
  );
  return 'ok';
end $$;
revoke all on function public.register_push_device(text, text, text) from public, anon;
grant execute on function public.register_push_device(text, text, text) to authenticated;

-- Stops push reminders on the caller's browser. Works without a plan. Removing one that is already gone is not an error.
create or replace function public.remove_push_device(p_endpoint text) returns void
language sql volatile security definer set search_path = '' as $$
  delete from public.push_devices where user_id = auth.uid() and endpoint = p_endpoint;
$$;
revoke all on function public.remove_push_device(text) from public, anon;
grant execute on function public.remove_push_device(text) to authenticated;

-- Replaces the coming reminders of one of the caller's profiles. Answers 'ok', 'stale' or 'no-plan'.
--
-- Robustness / pitfalls guarded against:
-- - A device that is behind putting back old times: the list only counts for exactly the data it was made from, named by the profile's
--   generation and number (see sync_profiles in schema.sql). That row is locked until the end, so another device can't save in between,
--   and the profile can't be deleted. Otherwise the answer is 'stale' and nothing changes.
-- - A half-written list: old rows out and new rows in are one transaction.
-- - Sent again after a lost answer: the same list gives the same rows, and what was already delivered is remembered elsewhere.
-- - Too much: at most 500 reminders, and an account keeps its 5000 soonest over all profiles. The app sends the soonest ones.
--   Those more than an hour past are never sent, so they are dropped first and take nobody's place.
-- - Another account's profile: only ever the caller's own id.
-- - Waiting for each other for ever, when another profile is deleted at the same moment (that takes its reminders too): reminders of
--   other profiles that someone else is working on are skipped. The lock on this profile's row keeps its own safe.
drop function if exists public.save_push_reminders(text, bigint, jsonb); -- from an earlier version of this file
create or replace function public.save_push_reminders(p_profile_id text, p_generation uuid, p_seq bigint, p_reminders jsonb) returns text
language plpgsql volatile security definer set search_path = '' as $$
declare
  caller uuid := auth.uid();
begin
  if caller is null then
    raise exception 'sign in first' using errcode = '42501';
  end if;
  if jsonb_typeof(p_reminders) is distinct from 'array' or jsonb_array_length(p_reminders) > 500 then
    raise exception 'reminders must be a list of at most 500' using errcode = '22023';
  end if;
  if not public.push_allowed(caller) then
    return 'no-plan';
  end if;
  perform 1 from public.sync_profiles
  where user_id = caller and profile_id = p_profile_id and generation = p_generation and seq = p_seq and deleted_at is null for share;
  if not found then
    return 'stale';
  end if;
  -- One save per account at a time: two devices with the same data would insert the same rows, and two profiles could pass the limit
  perform pg_advisory_xact_lock(hashtextextended('push_reminders:' || caller::text, 0));
  delete from public.push_reminders where user_id = caller and profile_id = p_profile_id;
  delete from public.push_reminders where (user_id, profile_id, task_id) in (
    select user_id, profile_id, task_id from public.push_reminders where user_id = caller and remind_at <= now() - interval '1 hour' for update skip locked
  );
  insert into public.push_reminders (user_id, profile_id, task_id, remind_at, title, body)
  select caller, p_profile_id, item.task_id, item.remind_at, item.title, item.body
  from jsonb_to_recordset(p_reminders) as item (task_id text, remind_at timestamptz, title text, body text)
  where (item.remind_at <= now() - interval '1 hour') is not true -- one without a time makes the table refuse the whole list
  on conflict do nothing;
  delete from public.push_reminders where (user_id, profile_id, task_id) in (
    select kept.user_id, kept.profile_id, kept.task_id
    from (select profile_id, task_id from public.push_reminders where user_id = caller order by remind_at, profile_id, task_id offset 5000) extra
    join public.push_reminders kept on kept.user_id = caller and kept.profile_id = extra.profile_id and kept.task_id = extra.task_id
    for update of kept skip locked
  );
  return 'ok';
end $$;
revoke all on function public.save_push_reminders(text, uuid, bigint, jsonb) from public, anon;
grant execute on function public.save_push_reminders(text, uuid, bigint, jsonb) to authenticated;

-- A deleted profile takes its reminders with it, however it was deleted. A trigger and not a foreign key, because the profile's row
-- stays as a note that it was deleted.
create or replace function public.drop_push_reminders() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.push_reminders where user_id = old.user_id and profile_id = old.profile_id;
  return null;
end $$;
revoke all on function public.drop_push_reminders() from public, anon, authenticated;
drop trigger if exists drop_push_reminders on public.user_snapshots; -- from an earlier version of this file
create or replace trigger drop_push_reminders after update of deleted_at on public.sync_profiles
  for each row when (new.deleted_at is not null and old.deleted_at is null) execute function public.drop_push_reminders();

-- For the function send-reminders only: takes the deliveries that are due and returns what to send.
--
-- Robustness / pitfalls guarded against:
-- - Sent twice by two runs at once: a delivery is one row with a unique key. The insert, or the update of a claim that ran out, is
--   one statement, so only one run gets it.
-- - A run that stops halfway: its claim ends after 3 minutes (a run stops itself well before that) and the next run takes it. If
--   the message had gone out and only the note of it was lost, it is sent again under the same tag, which replaces the first.
-- - Trying for ever: at most 3 attempts, and nothing more than an hour late. The app shows older ones when it opens.
-- - A plan that ended after the reminders were saved: checked again here.
-- - A device registered after the reminder's time: not sent.
-- - A sign-in that has ended ("Sign out everywhere", a lost phone, a session that ran out): the device is forgotten before anything is
--   claimed, so a device that is signed out gets no titles, even if the app was never opened on it again.
-- - Too much for one run: at most p_limit (never over 500). The rest is for the next run.
-- - One account with very many reminders at once: accounts take turns (everyone's first message, then everyone's second), so it can
--   only delay its own.
-- - A long queue that makes the claim itself too slow: the messages are put in order first, and plans are looked up in that order only
--   until p_limit messages are found (`offset 0` keeps the two steps apart).
create or replace function public.claim_push_deliveries(p_limit integer) returns table (
  delivery_id uuid, attempt integer, endpoint text, p256dh text, auth text,
  profile_id text, task_id text, remind_at timestamptz, title text, body text
)
language plpgsql volatile security definer set search_path = '' as $$
#variable_conflict use_column
begin
  delete from public.push_deliveries where remind_at < now() - interval '2 days';
  delete from public.push_reminders where remind_at < now() - interval '2 days';
  delete from public.push_devices where not exists (
    select 1 from auth.sessions where sessions.id = push_devices.session_id and sessions.user_id = push_devices.user_id
      and (sessions.not_after is null or sessions.not_after > now())
  );
  return query
  with waiting as (
    select reminder.user_id, device.id as device_id, reminder.profile_id, reminder.task_id, reminder.remind_at,
      row_number() over (partition by reminder.user_id order by reminder.remind_at, device.id, reminder.profile_id, reminder.task_id) as turn
    from public.push_reminders reminder
    join public.push_devices device on device.user_id = reminder.user_id and device.created_at <= reminder.remind_at
    left join public.push_deliveries earlier on earlier.device_id = device.id and earlier.profile_id = reminder.profile_id
      and earlier.task_id = reminder.task_id and earlier.remind_at = reminder.remind_at
    where reminder.remind_at <= now() and reminder.remind_at > now() - interval '1 hour'
      and (earlier.id is null or (earlier.finished_at is null and earlier.attempts < 3 and earlier.claimed_at < now() - interval '3 minutes'))
  ), due as (
    select next.device_id, next.profile_id, next.task_id, next.remind_at
    from (select * from waiting where waiting.turn <= least(p_limit, 500) order by waiting.turn, waiting.remind_at offset 0) next
    where public.push_allowed(next.user_id)
    order by next.turn, next.remind_at -- already in this order, so this sorts nothing again
    limit least(greatest(coalesce(p_limit, 0), 0), 500)
  ), claimed as (
    insert into public.push_deliveries as delivery (device_id, profile_id, task_id, remind_at)
    select due.device_id, due.profile_id, due.task_id, due.remind_at from due
    on conflict (device_id, profile_id, task_id, remind_at) do update
      set attempts = delivery.attempts + 1, claimed_at = now()
      where delivery.finished_at is null and delivery.attempts < 3 and delivery.claimed_at < now() - interval '3 minutes'
    returning delivery.id, delivery.attempts, delivery.device_id, delivery.profile_id, delivery.task_id, delivery.remind_at
  )
  select claimed.id, claimed.attempts, device.endpoint, device.p256dh, device.auth,
    claimed.profile_id, claimed.task_id, claimed.remind_at, reminder.title, reminder.body
  from claimed
  join public.push_devices device on device.id = claimed.device_id
  join public.push_reminders reminder on reminder.user_id = device.user_id and reminder.profile_id = claimed.profile_id
    and reminder.task_id = claimed.task_id and reminder.remind_at = claimed.remind_at;
end $$;
revoke all on function public.claim_push_deliveries(integer) from public, anon, authenticated;
grant execute on function public.claim_push_deliveries(integer) to service_role;

-- For the function send-reminders only: notes how a delivery ended. True when it was noted.
--   'sent' or 'refused': finished, never tried again.   'retry': the next run may take it.   'gone': the device is forgotten.
--
-- Robustness / pitfalls guarded against:
-- - A slow run reporting on a delivery that another run has taken since: the attempt number must still be the same.
-- - Reported twice: a finished delivery is left alone.
create or replace function public.finish_push_delivery(p_delivery uuid, p_attempt integer, p_outcome text) returns boolean
language plpgsql volatile security definer set search_path = '' as $$
declare
  changed integer;
begin
  if p_outcome = 'gone' then
    delete from public.push_devices where id = (
      select device_id from public.push_deliveries where id = p_delivery and attempts = p_attempt and finished_at is null
    );
  elsif p_outcome = 'retry' then
    update public.push_deliveries set claimed_at = '-infinity' where id = p_delivery and attempts = p_attempt and finished_at is null;
  elsif p_outcome in ('sent', 'refused') then
    update public.push_deliveries set finished_at = now() where id = p_delivery and attempts = p_attempt and finished_at is null;
  else
    raise exception 'unknown outcome %', p_outcome using errcode = '22023';
  end if;
  get diagnostics changed = row_count;
  return changed > 0;
end $$;
revoke all on function public.finish_push_delivery(uuid, integer, text) from public, anon, authenticated;
grant execute on function public.finish_push_delivery(uuid, integer, text) to service_role;

-- To remove push reminders from this server (first stop the schedule: select cron.unschedule('send-reminders');):
--   drop trigger drop_push_reminders on public.sync_profiles;
--   drop function public.drop_push_reminders(), public.finish_push_delivery(uuid, integer, text), public.claim_push_deliveries(integer),
--     public.save_push_reminders(text, uuid, bigint, jsonb), public.remove_push_device(text), public.register_push_device(text, text, text),
--     public.push_server_key(), public.push_allowed(uuid);
--   drop table public.push_deliveries, public.push_reminders, public.push_devices, public.push_settings;
