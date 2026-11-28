-- A report is an event. A SPOT is the persistent place reports attach to:
-- the same corner reported eleven times is one spot with eleven reports.
set search_path = public, extensions;

create table spots (
  id uuid primary key default gen_random_uuid(),
  city_id int references cities (id),
  jurisdiction_id bigint references jurisdictions (id),
  lat double precision not null,
  lng double precision not null,
  geog extensions.geography(Point, 4326)
    generated always as (
      extensions.st_setsrid(extensions.st_makepoint(lng, lat), 4326)::extensions.geography
    ) stored,
  landmark text,

  first_reported_at timestamptz not null default now(),
  last_reported_at  timestamptz not null default now(),
  last_cleared_at   timestamptz,
  times_reported int not null default 0,
  times_cleared  int not null default 0,
  -- How many times it came back after a clearing; the weight for avg_days_to_recur.
  times_recurred int not null default 0,
  avg_days_to_recur real,

  cause text check (cause in ('no_bin_nearby', 'van_does_not_come', 'van_timing',
                              'construction_debris', 'commercial_dumping', 'unknown'))
        default 'unknown',
  is_chronic boolean not null default false,
  state text not null default 'active'
        check (state in ('active', 'cleared', 'monitored', 'fixed_permanently')),

  -- Set by mark_spot_fixed() (admin, SQL only). Cleared again automatically
  -- if the spot is reported after the fix.
  fixed_at   timestamptz,
  fixed_note text,
  -- Raised when the community rejects a clearing.
  needs_review boolean not null default false
);
create index spots_geog_idx on spots using gist (geog);
create index spots_city_state_idx on spots (city_id, state);

-- No direct client access; everything goes through the functions below.
alter table spots enable row level security;

alter table reports
  add column spot_id uuid references spots (id),
  -- The reporter's answer on the "This keeps coming back" screen.
  add column cause_guess text check (cause_guess in ('no_bin_nearby', 'van_does_not_come', 'van_timing',
                                                     'construction_debris', 'commercial_dumping')),
  -- Small photo for slow connections (the driver page).
  add column thumb_url text,
  -- Set when a driver's clearing closes this report.
  add column cleared_at timestamptz,
  add column cleared_item_id bigint;

create index reports_spot_id_idx on reports (spot_id);

comment on column reports.cause_guess is 'Reporter''s guess why a chronic spot keeps coming back. The spot''s cause is the most common guess.';

-- ------------------------------------------------------------
-- Matching: nearest spot in the same city within the match radius,
-- or a new spot.
-- ------------------------------------------------------------
create or replace function match_or_create_spot(
  p_city_id int, p_lat double precision, p_lng double precision)
returns uuid
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_id uuid;
  v_point geography := ST_SetSRID(ST_MakePoint(p_lng, p_lat), 4326)::geography;
begin
  -- Two reports of a brand-new pile arriving together must not make two spots.
  perform pg_advisory_xact_lock(hashtext('spot-match:' || coalesce(p_city_id, 0)));

  select id into v_id from spots
  where city_id is not distinct from p_city_id
    and ST_DWithin(geog, v_point, spot_match_radius_m())
  order by ST_Distance(geog, v_point)
  limit 1;

  if v_id is null then
    insert into spots (city_id, lat, lng) values (p_city_id, p_lat, p_lng)
    returning id into v_id;
  end if;
  return v_id;
end $$;

-- ------------------------------------------------------------
-- Rolls one report into its spot's history.
-- ------------------------------------------------------------
create or replace function spot_add_report(p_spot_id uuid, p_landmark text, p_at timestamptz)
returns void
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  s spots;
  v_recur boolean;
  v_days real;
  v_ward bigint;
begin
  select * into s from spots where id = p_spot_id for update;

  -- A RECURRENCE: the spot was cleared after its last report, and is dirty again.
  v_recur := s.times_reported > 0
             and s.last_cleared_at is not null
             and s.last_cleared_at > s.last_reported_at;
  if v_recur then
    v_days := greatest(extract(epoch from (p_at - s.last_cleared_at)) / 86400, 0);
  end if;

  if s.jurisdiction_id is null then
    select j.id into v_ward from jurisdictions_at(s.lat, s.lng) j where j.level = 'ward' limit 1;
  end if;

  update spots set
    times_reported    = times_reported + 1,
    first_reported_at = case when s.times_reported = 0 then p_at else least(first_reported_at, p_at) end,
    last_reported_at  = case when s.times_reported = 0 then p_at else greatest(last_reported_at, p_at) end,
    -- Reported again means dirty again — including after a "permanent" fix:
    -- a fix that did not hold is not a fix.
    state      = 'active',
    fixed_at   = null,
    fixed_note = null,
    times_recurred    = times_recurred + case when v_recur then 1 else 0 end,
    avg_days_to_recur = case
      when v_recur then (coalesce(avg_days_to_recur, 0) * times_recurred + v_days) / (times_recurred + 1)
      else avg_days_to_recur
    end,
    -- Copied down from the first report that has them.
    landmark        = coalesce(landmark, nullif(btrim(p_landmark), '')),
    jurisdiction_id = coalesce(jurisdiction_id, v_ward)
  where id = p_spot_id;

  update spots set is_chronic = true
  where id = p_spot_id
    and not is_chronic
    and times_reported >= spot_chronic_recurrences() + 1
    and times_recurred >= spot_chronic_recurrences();
end $$;

-- The spot's cause is the answer most reporters gave (latest wins a tie).
create or replace function spot_refresh_cause(p_spot_id uuid)
returns void
language sql
security definer
set search_path = public
as $$
  update spots set cause = coalesce((
    select cause_guess from reports
    where spot_id = p_spot_id and cause_guess is not null
    group by cause_guess
    order by count(*) desc, max(created_at) desc
    limit 1
  ), 'unknown')
  where id = p_spot_id;
$$;

-- ------------------------------------------------------------
-- Report triggers. Never deletes or merges reports: history is the data.
-- Runs for every insert (API and seeds). Named so it fires after
-- reports_enforce_rules (before-triggers run in name order).
-- ------------------------------------------------------------
create or replace function reports_attach_spot()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  -- Only a driver's clearing may set these.
  new.cleared_at := null;
  new.cleared_item_id := null;
  new.spot_id := match_or_create_spot(new.city_id, new.lat, new.lng);
  perform spot_add_report(new.spot_id, new.landmark, coalesce(new.created_at, now()));
  return new;
end $$;

create trigger reports_spot_attach
before insert on reports
for each row execute function reports_attach_spot();

create or replace function reports_spot_cause()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  perform spot_refresh_cause(new.spot_id);
  return new;
end $$;

create trigger reports_spot_cause
after insert on reports
for each row when (new.cause_guess is not null)
execute function reports_spot_cause();

-- ------------------------------------------------------------
-- For the wizard: is there already a spot here, and is it chronic?
-- Read-only; never creates a spot.
-- ------------------------------------------------------------
create or replace function spot_at(p_city_id int, p_lat double precision, p_lng double precision)
returns table (spot_id uuid, is_chronic boolean, times_reported int)
language sql
stable
security definer
set search_path = public, extensions
as $$
  select s.id, s.is_chronic, s.times_reported
  from spots s
  where s.city_id is not distinct from p_city_id
    and ST_DWithin(s.geog, ST_SetSRID(ST_MakePoint(p_lng, p_lat), 4326)::geography, spot_match_radius_m())
  order by ST_Distance(s.geog, ST_SetSRID(ST_MakePoint(p_lng, p_lat), 4326)::geography)
  limit 1;
$$;

-- Internal functions are not for clients.
revoke execute on function match_or_create_spot(int, double precision, double precision) from public, anon, authenticated;
revoke execute on function spot_add_report(uuid, text, timestamptz) from public, anon, authenticated;
revoke execute on function spot_refresh_cause(uuid) from public, anon, authenticated;
revoke execute on function reports_attach_spot() from public, anon, authenticated;
revoke execute on function reports_spot_cause() from public, anon, authenticated;
grant execute on function spot_at(int, double precision, double precision) to anon;

-- ------------------------------------------------------------
-- Backfill: attach every existing report to a spot, oldest first.
-- ------------------------------------------------------------
do $$
declare
  r record;
  v_spot uuid;
begin
  for r in select id, city_id, lat, lng, landmark, created_at from reports where spot_id is null order by created_at loop
    v_spot := match_or_create_spot(r.city_id, r.lat, r.lng);
    update reports set spot_id = v_spot where id = r.id;
    perform spot_add_report(v_spot, r.landmark, r.created_at);
  end loop;
end $$;

-- Spots whose every report is already marked cleared are not dirty now.
update spots s set state = 'cleared'
where not exists (select 1 from reports r where r.spot_id = s.id and r.status <> 'cleared');

reset search_path;
