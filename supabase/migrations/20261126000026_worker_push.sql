-- Web push for workers. TWO kinds only:
--   digest  — once a day at digest_time(): "9 spots in your area today."
--   severe  — immediately, severity 3 only: "Severe spot reported at <landmark>."
-- Everything else is an in-app badge. The push-dispatch edge function sends
-- them; the database only says when.
set search_path = public, extensions;

create extension if not exists pg_net;

create table push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  worker_id uuid references workers (id) on delete cascade not null,
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  created_at timestamptz default now()
);
create index push_subscriptions_worker_idx on push_subscriptions (worker_id);

-- What was sent, so the digest goes out at most once per worker per day.
create table push_log (
  worker_id uuid references workers (id) on delete cascade,
  kind text not null check (kind in ('digest', 'severe')),
  ref text not null,          -- the India date for digests, the report id for severe
  sent_at timestamptz default now(),
  primary key (worker_id, kind, ref)
);

revoke all on push_subscriptions, push_log from anon, authenticated;
alter table push_subscriptions enable row level security;
alter table push_log enable row level security;

grant select, insert (worker_id, endpoint, p256dh, auth), delete on push_subscriptions to authenticated;
create policy "worker manages own subscriptions" on push_subscriptions
  for all to authenticated
  using (worker_id = my_worker_id())
  with check (worker_id = my_worker_id());

-- Calls the push-dispatch edge function. Its URL and shared secret live in
-- the vault (set once per environment by scripts/setup_push.py); without
-- them this quietly does nothing, so pushes are simply off.
create or replace function dispatch_push(p_payload jsonb)
returns void
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_url text;
  v_secret text;
begin
  select decrypted_secret into v_url from vault.decrypted_secrets where name = 'push_dispatch_url';
  select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'push_dispatch_secret';
  if v_url is null or v_secret is null then
    return;
  end if;
  perform net.http_post(
    url := v_url,
    body := p_payload,
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-dispatch-secret', v_secret)
  );
end $$;

-- Severe reports only: never a push for every report.
create or replace function reports_push_severe()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  perform dispatch_push(jsonb_build_object('type', 'severe', 'report_id', new.id));
  return new;
end $$;

create trigger reports_push_severe
after insert on reports
for each row when (new.severity = 3)
execute function reports_push_severe();

-- (Re)schedules the morning digest from digest_time() (India time).
-- Run `select schedule_worker_digest();` after changing digest_time().
create or replace function schedule_worker_digest()
returns text
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_utc time := digest_time() - interval '5 hours 30 minutes';
  v_cron text := format('%s %s * * *', extract(minute from v_utc)::int, extract(hour from v_utc)::int);
begin
  perform cron.schedule('worker-digest', v_cron,
    $job$select public.dispatch_push(jsonb_build_object('type', 'digest'))$job$);
  return v_cron;
end $$;

do $$
begin
  perform schedule_worker_digest();
exception when others then
  raise notice 'digest not scheduled: %', sqlerrm;
end $$;

revoke execute on function dispatch_push(jsonb), reports_push_severe(), schedule_worker_digest()
  from public, anon, authenticated;

reset search_path;
