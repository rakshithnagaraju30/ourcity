-- Reports go on the public map as soon as they are submitted.
-- (There is no moderation dashboard; a report can still be hidden later by
-- setting moderation_status to anything other than 'approved'.)
-- Same function as before; only the forced moderation_status changes.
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

  -- Published immediately. Clients still cannot pick a status or backdate
  -- to dodge the daily cap.
  new.moderation_status := 'approved';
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
