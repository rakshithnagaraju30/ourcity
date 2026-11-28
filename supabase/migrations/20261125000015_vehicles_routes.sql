-- Vehicles, daily route sheets, and the driver's clear / skip actions.
set search_path = public, extensions;

create table vehicles (
  id serial primary key,
  city_id int references cities (id),
  -- The driver page lives at /route/<code>, and the URL is the only key.
  -- Use long, unguessable codes for real vehicles.
  code text not null unique,
  driver_name text,
  phone text,
  jurisdiction_id bigint references jurisdictions (id),
  is_active boolean default true
);

create table route_items (
  id bigserial primary key,
  vehicle_id int references vehicles (id),
  spot_id uuid references spots (id),
  due_date date not null,
  sequence smallint,
  state text default 'pending'
        check (state in ('pending', 'done', 'skipped', 'not_found')),
  completed_at timestamptz,
  proof_photo_url text,
  skip_reason text,
  unique (vehicle_id, spot_id, due_date),

  -- Why it is on the sheet: reported and dirty now, or predicted to be dirty again.
  reason text not null default 'reported' check (reason in ('reported', 'predicted')),
  -- True when it was cleared before anyone reported it: a predictive catch.
  was_predicted boolean,
  proof_lat double precision,
  proof_lng double precision,
  proof_accuracy real,
  proof_captured_at timestamptz,
  -- Community check of a clearing (see community verification migration).
  verification text check (verification in ('pending', 'verified', 'rejected')),
  created_at timestamptz not null default now()
);
create index route_items_vehicle_date_idx on route_items (vehicle_id, due_date);
create index route_items_spot_idx on route_items (spot_id);

alter table reports
  add constraint reports_cleared_item_fk foreign key (cleared_item_id) references route_items (id);

alter table vehicles enable row level security;
alter table route_items enable row level security;

-- "Today" for route sheets is the calendar day in India.
create or replace function india_today()
returns date
language sql stable
as $$ select (now() at time zone 'Asia/Kolkata')::date $$;

-- ------------------------------------------------------------
-- Daily generation. For each active vehicle (or just one), adds the spots
-- in its jurisdiction that are
--   (a) active — reported and not yet cleared, or
--   (b) chronic and PREDICTED dirty again: last_cleared_at + avg_days_to_recur
--       has passed, before anyone reports it.
-- Spots fixed permanently never appear. Ordered by greedy nearest-neighbour
-- from the jurisdiction's centroid so the sheet reads as a route.
-- Safe to run again: existing items are kept, new spots are appended.
-- Returns the number of items added.
-- ------------------------------------------------------------
create or replace function build_route_sheets(p_date date, p_vehicle_id int default null)
returns int
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v record;
  pick record;
  cur geography;
  seq int;
  added int := 0;
begin
  for v in
    select vh.id, j.geom
    from vehicles vh
    left join jurisdictions j on j.id = vh.jurisdiction_id
    where vh.is_active and vh.jurisdiction_id is not null
      and (p_vehicle_id is null or vh.id = p_vehicle_id)
  loop
    cur := case when v.geom is not null then ST_Centroid(v.geom)::geography end;
    select coalesce(max(sequence), 0) into seq
    from route_items where vehicle_id = v.id and due_date = p_date;

    loop
      select s.id, s.geog, case when s.state = 'active' then 'reported' else 'predicted' end as reason
      into pick
      from spots s
      where s.state <> 'fixed_permanently'
        and (s.jurisdiction_id = (select jurisdiction_id from vehicles where id = v.id)
             or (v.geom is not null and ST_Contains(v.geom, ST_SetSRID(ST_Point(s.lng, s.lat), 4326))))
        and (
          s.state = 'active'
          or (s.is_chronic
              and s.last_cleared_at is not null
              and s.avg_days_to_recur is not null
              and (s.last_cleared_at + make_interval(secs => s.avg_days_to_recur * 86400)) <= (p_date + 1)::timestamp at time zone 'Asia/Kolkata')
        )
        and not exists (
          select 1 from route_items ri
          where ri.vehicle_id = v.id and ri.spot_id = s.id and ri.due_date = p_date
        )
      order by case when cur is null then 0 else ST_Distance(s.geog, cur) end, s.first_reported_at
      limit 1;

      exit when not found;

      seq := seq + 1;
      insert into route_items (vehicle_id, spot_id, due_date, sequence, reason)
      values (v.id, pick.id, p_date, seq, pick.reason)
      on conflict (vehicle_id, spot_id, due_date) do nothing;
      added := added + 1;
      cur := pick.geog;
    end loop;
  end loop;
  return added;
end $$;

-- ------------------------------------------------------------
-- Driver page data: today's sheet for the vehicle with this code, or null.
-- Builds today's sheet first if it was never built.
-- ------------------------------------------------------------
create or replace function route_sheet(p_code text)
returns json
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v vehicles;
  v_today date := india_today();
begin
  select * into v from vehicles where code = p_code and is_active;
  if not found then return null; end if;

  if not exists (select 1 from route_items where vehicle_id = v.id and due_date = v_today) then
    perform build_route_sheets(v_today, v.id);
  end if;

  return json_build_object(
    'vehicle', v.code,
    'date', v_today,
    'proof_radius_m', proof_radius_m(),
    'items', coalesce((
      select json_agg(json_build_object(
        'id', ri.id,
        'sequence', ri.sequence,
        'state', ri.state,
        'skip_reason', ri.skip_reason,
        'completed_at', ri.completed_at,
        'lat', s.lat,
        'lng', s.lng,
        'landmark', coalesce(s.landmark, (
          select r.landmark from reports r
          where r.spot_id = s.id and r.landmark is not null
          order by r.created_at desc limit 1)),
        'ward', j.name,
        'is_chronic', s.is_chronic,
        'recur_days', case when s.is_chronic then round(s.avg_days_to_recur) end,
        'thumb_url', (
          select coalesce(r.thumb_url, r.photo_url) from reports r
          where r.spot_id = s.id order by r.created_at desc limit 1)
      ) order by ri.sequence)
      from route_items ri
      join spots s on s.id = ri.spot_id
      left join jurisdictions j on j.id = s.jurisdiction_id
      where ri.vehicle_id = v.id and ri.due_date = v_today
    ), '[]'::json)
  );
end $$;

-- ------------------------------------------------------------
-- Driver marks an item cleared with a proof photo.
-- Rejects a photo taken further than proof_radius_m() from the spot:
-- the right place, proven by geography.
-- Repeating the call for an item already done is a no-op (queued retries).
-- ------------------------------------------------------------
create or replace function complete_route_item(
  p_code text, p_item_id bigint,
  p_lat double precision, p_lng double precision, p_accuracy real,
  p_captured_at timestamptz, p_photo_url text)
returns void
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  item route_items;
  s spots;
  v_at timestamptz;
begin
  select ri.* into item
  from route_items ri join vehicles vh on vh.id = ri.vehicle_id
  where ri.id = p_item_id and vh.code = p_code and vh.is_active
  for update of ri;
  if not found then
    raise exception 'route_item_not_found' using errcode = 'PT404';
  end if;
  if item.state = 'done' then return; end if;
  if item.state <> 'pending' then
    raise exception 'route_item_closed' using errcode = 'PT409';
  end if;
  if coalesce(btrim(p_photo_url), '') = '' or p_lat is null or p_lng is null then
    raise exception 'proof_required' using errcode = 'PT400';
  end if;

  select * into s from spots where id = item.spot_id for update;

  if ST_Distance(s.geog, ST_SetSRID(ST_MakePoint(p_lng, p_lat), 4326)::geography) > proof_radius_m() then
    raise exception 'proof_too_far' using errcode = 'PT422',
      detail = format('Proof must be taken within %s m of the spot.', proof_radius_m());
  end if;

  -- When the photo was taken (it may have waited in an offline queue),
  -- but never in the future and never more than a day back.
  v_at := least(now(), greatest(coalesce(p_captured_at, now()), now() - interval '1 day'));

  update route_items set
    state = 'done',
    completed_at = v_at,
    proof_photo_url = p_photo_url,
    proof_lat = p_lat,
    proof_lng = p_lng,
    proof_accuracy = p_accuracy,
    proof_captured_at = p_captured_at,
    -- Nobody had reported it since the last clearing: cleaned before it was reported.
    was_predicted = (s.state <> 'active'),
    verification = 'pending'
  where id = item.id;

  update spots set
    last_cleared_at = v_at,
    times_cleared = times_cleared + 1,
    state = 'cleared',
    needs_review = false
  where id = s.id;

  update reports set status = 'cleared', cleared_at = v_at, cleared_item_id = item.id
  where spot_id = s.id and status <> 'cleared';
end $$;

-- Driver can't do this one. "Nothing there" is recorded as not_found.
create or replace function skip_route_item(p_code text, p_item_id bigint, p_reason text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_reason not in ('not_accessible', 'too_large', 'nothing_there', 'not_our_area') then
    raise exception 'bad_skip_reason' using errcode = 'PT400';
  end if;

  update route_items ri set
    state = case when p_reason = 'nothing_there' then 'not_found' else 'skipped' end,
    skip_reason = p_reason,
    completed_at = now()
  from vehicles vh
  where vh.id = ri.vehicle_id and vh.code = p_code and vh.is_active
    and ri.id = p_item_id and ri.state = 'pending';

  if not found and not exists (
    select 1 from route_items ri join vehicles vh on vh.id = ri.vehicle_id
    where ri.id = p_item_id and vh.code = p_code
  ) then
    raise exception 'route_item_not_found' using errcode = 'PT404';
  end if;
end $$;

revoke execute on function build_route_sheets(date, int) from public, anon, authenticated;
grant execute on function route_sheet(text) to anon;
grant execute on function complete_route_item(text, bigint, double precision, double precision, real, timestamptz, text) to anon;
grant execute on function skip_route_item(text, bigint, text) to anon;

-- Build every sheet at 05:00 India time (23:30 UTC the day before).
-- If pg_cron is unavailable the driver page still builds its sheet on first open.
do $$
begin
  create extension if not exists pg_cron;
  perform cron.schedule(
    'build-route-sheets',
    '30 23 * * *',
    $cron$select public.build_route_sheets(public.india_today())$cron$
  );
exception when others then
  raise notice 'pg_cron not scheduled: %', sqlerrm;
end $$;

reset search_path;
