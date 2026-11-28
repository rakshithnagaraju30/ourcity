-- ============================================================
-- Daily per-device report cap.
-- CHANGE THE LIMIT HERE. This is the only place it is defined;
-- the trigger below and the client both read it from this function.
-- ============================================================
create or replace function daily_report_limit()
returns int
language sql
immutable
as $$ select 5 $$;

grant execute on function daily_report_limit() to anon;

alter table reports
  add constraint reports_description_length check (char_length(description) <= 280),
  add constraint reports_fingerprint_length check (char_length(fingerprint) between 8 and 64);

create index reports_fingerprint_created_at_idx on reports (fingerprint, created_at);

-- Runs before every insert that comes through the API (anon / authenticated).
-- Inserts made directly as postgres or service_role (seeds, admin work) skip it.
-- security definer so the count can see this device's pending rows, which
-- anon cannot read under RLS.
create or replace function enforce_report_rules()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  -- "Today" means the current calendar day in India.
  day_start timestamptz :=
    date_trunc('day', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata';
  todays_count int;
begin
  if coalesce(auth.role(), '') not in ('anon', 'authenticated') then
    return new;
  end if;

  -- Clients cannot self-approve, pick a status, or backdate to dodge the cap.
  new.moderation_status := 'pending';
  new.status := 'open';
  new.created_at := now();

  if new.fingerprint is null then
    raise exception 'fingerprint is required' using errcode = '22023';
  end if;

  -- Serialise inserts per device so parallel requests cannot exceed the cap.
  perform pg_advisory_xact_lock(hashtext(new.fingerprint));

  select count(*) into todays_count
  from reports
  where fingerprint = new.fingerprint
    and created_at >= day_start;

  if todays_count >= daily_report_limit() then
    -- PT429 makes PostgREST respond with HTTP 429.
    raise exception 'daily_report_limit_reached'
      using errcode = 'PT429',
            detail  = format('Limit is %s reports per device per day.', daily_report_limit());
  end if;

  return new;
end;
$$;

create trigger reports_enforce_rules
before insert on reports
for each row execute function enforce_report_rules();
