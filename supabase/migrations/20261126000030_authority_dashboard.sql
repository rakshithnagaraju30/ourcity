-- ============================================================
-- AUTHORITY DASHBOARD — reopen tracking, SLA deadlines, ward metrics,
-- fixed-grid hotspots, and the admins who may read them.
--
-- The headline number is NOT the resolution rate. It is how often a
-- report marked clean came back. Everything here exists to make that
-- number trustworthy:
--   * first_cleared_at is written once and never overwritten or cleared,
--     so a false closure is never erased by a later clearance;
--   * reopened_count only ever goes up, and only in one trigger.
--
-- Scoping: every base table an admin can reach has an RLS policy.
-- Materialised views cannot carry RLS in Postgres, so they are closed to
-- the API entirely and read through dashboard_* views that apply the same
-- admin predicate (city, and for zone admins the wards inside the zone).
-- Constants come from 20261126000029_dashboard_tuning.sql.
-- ============================================================
set search_path = public, extensions;

-- ════════════════════════════════════════════
-- 1. REPORTS: geometry, SLA deadline, reopen history
-- ════════════════════════════════════════════
alter table reports
  add column geom geometry(Point, 4326)
    generated always as (ST_SetSRID(ST_MakePoint(lng, lat), 4326)) stored,
  add column sla_due_at timestamptz,
  add column reopened_count int not null default 0,
  add column first_cleared_at timestamptz,
  -- The manual moderation step for faces and number plates: set when an
  -- admin has checked the photos (and blurred them if needed).
  add column photos_checked_at timestamptz;

create index reports_geom_idx on reports using gist (geom);
create index reports_city_status_idx on reports (city_id, status, created_at desc);

comment on column reports.first_cleared_at is
  'When this report was FIRST marked cleared. Written once, never overwritten or cleared: the evidence of a false closure.';
comment on column reports.reopened_count is
  'Times this report went from cleared back to open: its clearance was rejected, or a new report landed within reopen_radius_m() after it was cleared.';

-- SLA hours per category, the values India's national Swachhata app uses,
-- so these numbers are comparable to the incumbent's.
-- The wizard stores construction debris as 'debris' (see src/lib/categories.js),
-- so that is the key used here.
create table sla_rules (
  category text primary key,
  hours int not null check (hours > 0)
);
insert into sla_rules (category, hours) values
  ('garbage_pile', 12),
  ('overflowing_bin', 12),
  ('debris', 48),            -- "construction_debris" in the Swachhata list
  ('dead_animal', 48),
  ('burning_waste', 12),
  ('other', 48);

-- ---- backfill, before the tracking triggers exist ----------------------
update reports r set sla_due_at = r.created_at + make_interval(hours => coalesce(
  (select s.hours from sla_rules s where s.category = r.category),
  (select s.hours from sla_rules s where s.category = 'other')));

-- Best effort from the history that survives: the current clearance, any
-- clearance a worker filed for this report, and van clearings of its spot
-- that the community rejected.
update reports r set
  first_cleared_at = x.first_at,
  reopened_count = x.reopens
from (
  select r2.id,
         least(r2.cleared_at,
               (select min(c.captured_at) from clearances c where c.report_id = r2.id),
               (select min(ri.completed_at) from route_items ri
                where ri.spot_id = r2.spot_id and ri.verification = 'rejected' and ri.completed_at > r2.created_at)) as first_at,
         (select count(*) from clearances c where c.report_id = r2.id and c.review_status = 'rejected')::int
         + (select count(*) from route_items ri
            where ri.spot_id = r2.spot_id and ri.verification = 'rejected' and ri.completed_at > r2.created_at)::int as reopens
  from reports r2
) x
where x.id = r.id and (x.first_at is not null or x.reopens > 0);

-- ---- insert: deadline and clean history --------------------------------
-- Named to run after reports_enforce_rules (which fixes created_at) and
-- before reports_spot_attach: before-triggers run in name order.
create or replace function reports_sla_defaults()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  -- Clients never write these.
  new.reopened_count := 0;
  new.first_cleared_at := case when new.status = 'cleared' then coalesce(new.created_at, now()) end;
  new.photos_checked_at := null;
  new.sla_due_at := coalesce(new.created_at, now()) + make_interval(hours => coalesce(
    (select hours from sla_rules where category = new.category),
    (select hours from sla_rules where category = 'other')));
  return new;
end $$;

create trigger reports_sla_defaults
before insert on reports
for each row execute function reports_sla_defaults();

-- ---- update: the ONLY place reopened_count changes ---------------------
-- Every path that rejects a clearance (community vote, office review) or
-- reopens a report (a new report nearby) sets status back to 'open'; this
-- trigger turns that into history.
create or replace function reports_track_clearing()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  new.reopened_count := old.reopened_count
    + case when old.status = 'cleared' and new.status = 'open' then 1 else 0 end;

  if old.first_cleared_at is not null then
    new.first_cleared_at := old.first_cleared_at;       -- never overwritten
  elsif new.status = 'cleared' and old.status is distinct from 'cleared' then
    new.first_cleared_at := coalesce(new.cleared_at, now());
  else
    new.first_cleared_at := null;
  end if;

  new.sla_due_at := old.sla_due_at;
  return new;
end $$;

create trigger reports_track_clearing
before update on reports
for each row execute function reports_track_clearing();

-- ---- insert: a new report near a cleared one reopens it ----------------
-- The ORIGINAL is the cleared report within reopen_radius_m() whose
-- clearance is the most recent (nearest wins a tie).
create or replace function reports_reopen_nearby()
returns trigger
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_orig reports;
begin
  if new.moderation_status is distinct from 'approved' then
    return new;
  end if;

  select r.* into v_orig
  from reports r
  where r.city_id is not distinct from new.city_id
    and r.id <> new.id
    and r.status = 'cleared'
    and r.moderation_status = 'approved'
    and r.cleared_at is not null
    and r.cleared_at < new.created_at
    -- index-friendly box first (degrees, generous at Indian latitudes), then exact metres
    and r.geom && ST_Expand(new.geom, reopen_radius_m() / 80000.0)
    and ST_DWithin(r.geom::geography, new.geom::geography, reopen_radius_m())
  order by r.cleared_at desc, r.geom <-> new.geom
  limit 1
  for update;

  if not found then
    return new;
  end if;

  -- Same fields every other reopen path resets; reports_track_clearing
  -- counts the reopen and keeps first_cleared_at.
  update reports set
    status = 'open',
    cleared_at = null,
    cleared_item_id = null,
    cleared_clearance_id = null,
    cleared_by_worker_id = null,
    after_photo_url = null
  where id = v_orig.id;

  if v_orig.spot_id is not null then
    update spots set state = 'active' where id = v_orig.spot_id and state = 'cleared';
  end if;
  return new;
end $$;

create trigger reports_reopen_nearby
after insert on reports
for each row execute function reports_reopen_nearby();

revoke execute on function reports_sla_defaults(), reports_track_clearing(), reports_reopen_nearby()
  from public, anon, authenticated;

-- ════════════════════════════════════════════
-- 2. FACILITIES (may stay empty) and ADMINS
-- ════════════════════════════════════════════
create table facilities (
  id bigserial primary key,
  city_id int references cities (id),
  kind text check (kind in ('bin', 'collection_point', 'transfer_station')),
  name text,
  geom geometry(Point, 4326) not null
);
create index facilities_geom_idx on facilities using gist (geom);
create index facilities_city_kind_idx on facilities (city_id, kind);

create table admins (
  auth_user_id uuid references auth.users (id) primary key,
  city_id int references cities (id) not null,
  scope text not null check (scope in ('city', 'zone')),
  zone_jurisdiction_id bigint references jurisdictions (id),
  name text,
  check ((scope = 'city' and zone_jurisdiction_id is null)
      or (scope = 'zone' and zone_jurisdiction_id is not null))
);
create index admins_city_idx on admins (city_id);
create index admins_zone_idx on admins (zone_jurisdiction_id);

-- A zone admin's zone must be a zone of their own city.
create or replace function admins_validate()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.scope = 'zone' and not exists (
    select 1 from jurisdictions z
    where z.id = new.zone_jurisdiction_id and z.level = 'zone' and z.city_id = new.city_id
  ) then
    raise exception 'zone_jurisdiction_id must be a zone in the same city' using errcode = '23514';
  end if;
  return new;
end $$;

create trigger admins_validate
before insert or update on admins
for each row execute function admins_validate();
revoke execute on function admins_validate() from public, anon, authenticated;

-- Which zone each ward is in: the zone containing a point inside the ward
-- (the same rule the office system uses). Wards rarely change, so it is
-- materialised and refreshed with the rest.
create materialized view ward_zones as
select distinct on (w.id) w.id as ward_id, z.id as zone_id, w.city_id
from jurisdictions w
join jurisdictions z on z.city_id = w.city_id and z.level = 'zone' and z.geom is not null
where w.level = 'ward'
  and w.geom is not null
  and ST_Intersects(z.geom, ST_PointOnSurface(w.geom))
order by w.id, z.id;
create unique index ward_zones_ward_idx on ward_zones (ward_id);
create index ward_zones_zone_idx on ward_zones (zone_id);

-- ---- admin helpers: stable security definer, evaluated once per statement
create or replace function admin_city_id() returns int
language sql stable security definer set search_path = public as $$
  select city_id from admins where auth_user_id = auth.uid();
$$;

create or replace function admin_is_city() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select scope = 'city' from admins where auth_user_id = auth.uid()), false);
$$;

-- 'city:<id>' or 'zone:<jurisdiction id>': which pre-computed totals are theirs.
create or replace function admin_scope_key() returns text
language sql stable security definer set search_path = public as $$
  select case when scope = 'city' then 'city:' || city_id else 'zone:' || zone_jurisdiction_id end
  from admins where auth_user_id = auth.uid();
$$;

-- The wards this admin may see: all of the city's, or those in their zone.
create or replace function admin_ward_ids() returns setof bigint
language sql stable security definer set search_path = public as $$
  select w.id
  from admins a
  join jurisdictions w on w.city_id = a.city_id and w.level = 'ward'
  where a.auth_user_id = auth.uid()
    and (a.scope = 'city'
         or w.id in (select wz.ward_id from ward_zones wz where wz.zone_id = a.zone_jurisdiction_id));
$$;

create or replace function admin_sees_report(p_report_id uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from reports r
    where r.id = p_report_id
      and r.moderation_status = 'approved'
      and r.city_id = admin_city_id()
      and (admin_is_city() or exists (
        select 1 from report_jurisdictions rj
        where rj.report_id = r.id and rj.jurisdiction_id in (select admin_ward_ids()))));
$$;

-- ════════════════════════════════════════════
-- 3. RLS for admins on the base tables
-- ════════════════════════════════════════════
revoke all on sla_rules, facilities, admins from anon, authenticated;
revoke usage, select on sequence facilities_id_seq from anon, authenticated;
alter table sla_rules enable row level security;
alter table facilities enable row level security;
alter table admins enable row level security;

grant select on sla_rules to authenticated;
create policy "signed-in users read SLA rules" on sla_rules
  for select to authenticated using (true);

grant select on admins to authenticated;
create policy "admin reads own row" on admins
  for select to authenticated using (auth_user_id = auth.uid());

grant select on facilities to authenticated;
create policy "admin reads own city's facilities" on facilities
  for select to authenticated using (city_id = (select admin_city_id()));

-- Reports: the new columns, and the admin's own city / zone.
grant select (sla_due_at, reopened_count, first_cleared_at, photos_checked_at) on reports to authenticated;

create policy "dashboard admin reads reports in scope" on reports
  for select to authenticated
  using (
    moderation_status = 'approved'
    and city_id = (select admin_city_id())
    and ((select admin_is_city())
         or exists (select 1 from report_jurisdictions rj
                    where rj.report_id = reports.id
                      and rj.jurisdiction_id in (select admin_ward_ids())))
  );

create policy "dashboard admin reads ward links in scope" on report_jurisdictions
  for select to authenticated
  using (jurisdiction_id in (select admin_ward_ids()));

create policy "dashboard admin reads wards in scope" on jurisdictions
  for select to authenticated
  using (id in (select admin_ward_ids()));

-- Elected representatives are public information; only the ones covering
-- the admin's wards.
grant select on representatives to authenticated;
create policy "dashboard admin reads representatives in scope" on representatives
  for select to authenticated
  using (jurisdiction_id in (select admin_ward_ids()));

-- ════════════════════════════════════════════
-- 4. HOTSPOTS — a fixed hexagonal grid
-- ════════════════════════════════════════════
-- ST_HexagonGrid is anchored at the projection's origin, not at the bounds
-- it is asked for, so a cell's (i, j) — and therefore its cell_id — never
-- changes between refreshes. That is what lets a hotspot be "bad for three
-- months". Each report is placed by generating only the grid cells around
-- its own point, which is the same grid as tiling the whole city bbox
-- without building tens of thousands of empty cells.
create materialized view hotspot_cells as
with pts as (
  select r.id, r.city_id, r.created_at, r.severity, r.category, r.status,
         nullif(btrim(coalesce(r.landmark, r.area_name)), '') as place,
         coalesce(r.first_cleared_at, r.cleared_at) as claimed_clean_at,
         ST_Transform(r.geom, 3857) as g,
         -- Web Mercator stretches ground distance by 1/cos(latitude); scaling
         -- the hexagon edge by the city's centre latitude keeps cells
         -- hex_cell_across_m() across on the ground.
         (hex_cell_across_m() / 2) / cos(radians(c.center_lat)) as edge
  from reports r
  join cities c on c.id = r.city_id
  where r.moderation_status = 'approved'
    and r.created_at >= now() - make_interval(days => hotspot_window_days())
    and c.min_lat is not null
    and r.lat between c.min_lat and c.max_lat     -- inside the city's bbox
    and r.lng between c.min_lng and c.max_lng
),
placed as (
  select p.*, h.i, h.j, h.geom as hex
  from pts p
  cross join lateral (
    select hg.i, hg.j, hg.geom
    from ST_HexagonGrid(p.edge, ST_Expand(p.g, p.edge)) hg
    where ST_Intersects(hg.geom, p.g)
    order by hg.i, hg.j              -- a point exactly on an edge: lowest cell wins
    limit 1
  ) h
),
flagged as (
  -- A RECURRENCE: an earlier report in this cell had already been marked
  -- clean before this one was made. A report's own clearance is always after
  -- it was made, so it never counts itself.
  select pl.*,
         coalesce(min(pl.claimed_clean_at) over (partition by pl.city_id, pl.i, pl.j) < pl.created_at, false)
           as is_recurrence
  from placed pl
),
cells as (
  select f.city_id, f.i, f.j,
         (array_agg(f.hex))[1] as hex,
         count(*)::int as total_reports,
         (count(*) filter (where f.is_recurrence))::int as recurrences,
         count(distinct date_trunc('month', f.created_at at time zone 'Asia/Kolkata'))::int as active_periods,
         min(f.created_at) as first_report_at,
         max(f.created_at) as last_report_at,
         max(f.severity) as worst_severity,
         (count(*) filter (where f.status <> 'cleared'))::int as open_count,
         mode() within group (order by f.category) as dominant_category,
         (array_agg(f.place order by f.created_at desc) filter (where f.place is not null))[1] as place,
         array_agg(f.id order by f.created_at) as report_ids
  from flagged f
  group by f.city_id, f.i, f.j
),
geo as (
  select c.*, ST_Transform(c.hex, 4326) as geom, ST_Transform(ST_Centroid(c.hex), 4326) as centre
  from cells c
)
select
  format('%s:%s:%s', g.city_id, g.i, g.j) as cell_id,
  g.city_id, g.i, g.j,
  ward.id as jurisdiction_id,
  g.total_reports, g.recurrences, g.active_periods,
  g.first_report_at, g.last_report_at, g.worst_severity, g.open_count,
  g.dominant_category, g.place, g.report_ids,
  (g.recurrences >= black_spot_min_recurrences()
   and g.active_periods >= black_spot_min_active_months()) as is_black_spot,
  bins.loaded as bins_loaded,
  bin.distance_m as nearest_bin_m,
  case
    when bins.loaded and bin.distance_m > bin_far_m() then 'no_bin_nearby'
    when g.dominant_category = 'debris' then 'construction_debris'
    else 'unknown'
  end as suggested_cause,
  case
    when bins.loaded and bin.distance_m > bin_far_m()
      then format('The nearest bin is %s m away, more than %s m.', round(bin.distance_m), bin_far_m())
    when g.dominant_category = 'debris'
      then 'Most reports here are construction debris.'
    when not bins.loaded
      then 'No bin data loaded, and the reports here are not mainly construction debris. Not enough data to suggest a cause.'
    else format('The nearest bin is %s m away and the reports here are not mainly construction debris. Not enough data to suggest a cause.',
                round(bin.distance_m))
  end as suggestion_reason,
  ST_Y(g.centre) as center_lat,
  ST_X(g.centre) as center_lng,
  ST_AsGeoJSON(g.geom, 6)::json as shape
from geo g
left join lateral (
  select j.id from jurisdictions j
  where j.level = 'ward' and j.city_id = g.city_id
    and j.geom && g.centre and ST_Contains(j.geom, g.centre)
  order by j.id limit 1
) ward on true
cross join lateral (
  select exists (select 1 from facilities f where f.city_id = g.city_id and f.kind = 'bin') as loaded
) bins
left join lateral (
  select ST_Distance(f.geom::geography, g.centre::geography) as distance_m
  from facilities f
  where f.city_id = g.city_id and f.kind = 'bin'
  order by f.geom <-> g.centre
  limit 1
) bin on true;

create unique index hotspot_cells_id_idx on hotspot_cells (cell_id);
create index hotspot_cells_city_idx on hotspot_cells (city_id);
create index hotspot_cells_ward_idx on hotspot_cells (jurisdiction_id);

-- Root cause, set by an admin. Kept in a table keyed by the stable cell_id
-- (a materialised view cannot be written to), and joined back in
-- dashboard_hotspots.
create table hotspot_causes (
  cell_id text primary key,
  city_id int not null references cities (id),
  cause text not null check (cause in ('no_bin_nearby', 'route_gap', 'collection_timing',
                                       'construction_debris', 'commercial_generator', 'unknown')),
  cause_note text check (char_length(cause_note) <= 500),
  set_by uuid references auth.users (id),
  set_at timestamptz not null default now()
);

create or replace function admin_can_see_cell(p_cell_id text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from hotspot_cells h
    where h.cell_id = p_cell_id
      and h.city_id = admin_city_id()
      and (admin_is_city() or h.jurisdiction_id in (select admin_ward_ids())));
$$;

create or replace function hotspot_causes_stamp()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  select city_id into new.city_id from hotspot_cells where cell_id = new.cell_id;
  if new.city_id is null then
    raise exception 'cell_not_found' using errcode = 'PT404';
  end if;
  new.set_by := auth.uid();
  new.set_at := now();
  return new;
end $$;

create trigger hotspot_causes_stamp
before insert or update on hotspot_causes
for each row execute function hotspot_causes_stamp();
revoke execute on function hotspot_causes_stamp() from public, anon, authenticated;

revoke all on hotspot_causes from anon, authenticated;
alter table hotspot_causes enable row level security;
grant select, insert (cell_id, cause, cause_note), update (cause, cause_note) on hotspot_causes to authenticated;

create policy "admin reads causes in scope" on hotspot_causes
  for select to authenticated using (admin_can_see_cell(cell_id));
create policy "admin sets causes in scope" on hotspot_causes
  for insert to authenticated with check (admin_can_see_cell(cell_id));
create policy "admin changes causes in scope" on hotspot_causes
  for update to authenticated using (admin_can_see_cell(cell_id)) with check (admin_can_see_cell(cell_id));

-- Runs as the caller, so the policies above decide.
create or replace function set_hotspot_cause(p_cell_id text, p_cause text, p_note text)
returns void
language sql
security invoker
set search_path = public
as $$
  insert into hotspot_causes (cell_id, cause, cause_note)
  values (p_cell_id, p_cause, nullif(btrim(p_note), ''))
  on conflict (cell_id) do update set cause = excluded.cause, cause_note = excluded.cause_note;
$$;

-- EXPLORATORY ONLY — not used by the dashboard's hotspot list. DBSCAN
-- recomputes clusters from scratch, so ids and shapes change every run; it
-- is here to find piles the fixed grid splits across a cell boundary.
-- Runs as the caller: an admin only clusters reports they may see.
create or replace function explore_report_clusters(p_days int default null)
returns table (cluster_id int, city_id int, report_count int,
               center_lat double precision, center_lng double precision, report_ids uuid[])
language sql
stable
security invoker
set search_path = public, extensions
as $$
  with pts as (
    select r.id, r.city_id,
           ST_SetSRID(ST_MakePoint(r.lng, r.lat), 4326) as pt,
           ST_Transform(ST_SetSRID(ST_MakePoint(r.lng, r.lat), 4326), 3857) as g,
           dbscan_eps_m() / cos(radians(c.center_lat)) as eps
    from reports r
    join cities c on c.id = r.city_id
    where r.moderation_status = 'approved'
      and r.created_at >= now() - make_interval(days => coalesce(p_days, hotspot_window_days()))
  ),
  clustered as (
    select p.*, ST_ClusterDBSCAN(p.g, eps := p.eps, minpoints := dbscan_min_points())
                  over (partition by p.city_id) as cid
    from pts p
  )
  select cid, city_id, count(*)::int,
         ST_Y(ST_Centroid(ST_Collect(pt))), ST_X(ST_Centroid(ST_Collect(pt))),
         array_agg(id order by id)
  from clustered
  where cid is not null
  group by city_id, cid
  order by count(*) desc;
$$;

-- ════════════════════════════════════════════
-- 5. WARD METRICS
-- ════════════════════════════════════════════
-- MEDIAN, never mean: one spot open 400 days destroys a mean.
create materialized view ward_metrics as
select
  j.id as jurisdiction_id, j.name, j.code, j.zone, j.city_id,
  count(r.id) filter (where r.status <> 'cleared')                as open_count,
  count(r.id)                                                     as total_count,
  count(r.id) filter (where r.status = 'cleared')                 as cleared_count,
  percentile_cont(0.5) within group (
    order by extract(epoch from (r.cleared_at - r.created_at))/3600
  ) filter (where r.cleared_at is not null)                       as median_hours_to_clear,
  count(r.id) filter (where r.reopened_count > 0)::numeric
    / nullif(count(r.id) filter (where r.first_cleared_at is not null), 0)
                                                                  as reopen_rate,
  count(r.id) filter (where r.reopened_count > 0)                 as reopened_count,
  count(r.id) filter (where r.first_cleared_at is not null)       as ever_cleared_count,
  count(r.id) filter (where r.status <> 'cleared' and now() > r.sla_due_at)
                                                                  as sla_breached,
  count(r.id) filter (where r.status <> 'cleared'
                        and r.created_at < now() - make_interval(days => stale_after_days()))
                                                                  as stale_count,
  max(r.created_at)                                               as last_report_at,
  (select count(*) from hotspot_cells h
   where h.jurisdiction_id = j.id and h.is_black_spot)            as black_spots
from jurisdictions j
left join report_jurisdictions rj on rj.jurisdiction_id = j.id
left join reports r on r.id = rj.report_id and r.moderation_status = 'approved'
where j.level = 'ward'
group by j.id;

create unique index on ward_metrics (jurisdiction_id);
create index ward_metrics_city_idx on ward_metrics (city_id);

-- ════════════════════════════════════════════
-- 6. CITY / ZONE TOTALS for the overview (medians can't be summed from wards)
-- ════════════════════════════════════════════
-- Every scope an admin can have: each city, and each zone.
create view dashboard_scopes as
select 'city:' || c.id as scope_key, c.id as city_id, null::bigint as zone_id from cities c
union all
select 'zone:' || z.id, z.city_id, z.id from jurisdictions z where z.level = 'zone' and z.city_id is not null;

-- Each approved report with its ward and zone.
create view report_scope_base as
select r.id, r.city_id, r.status, r.created_at, r.cleared_at, r.first_cleared_at,
       r.reopened_count, r.sla_due_at, w.ward_id, wz.zone_id
from reports r
left join lateral (
  select rj.jurisdiction_id as ward_id
  from report_jurisdictions rj
  join jurisdictions j on j.id = rj.jurisdiction_id and j.level = 'ward'
  where rj.report_id = r.id
  order by rj.jurisdiction_id
  limit 1
) w on true
left join ward_zones wz on wz.ward_id = w.ward_id
where r.moderation_status = 'approved' and r.city_id is not null;

create materialized view scope_metrics as
with m as (
  select
    case when grouping(b.zone_id) = 1 then 'city:' || b.city_id else 'zone:' || b.zone_id end as scope_key,
    count(*) filter (where b.status <> 'cleared') as open_count,
    percentile_cont(0.5) within group (
      order by extract(epoch from (b.cleared_at - b.created_at)) / 3600
    ) filter (where b.cleared_at is not null) as median_hours_to_clear,
    count(*) filter (where b.status <> 'cleared' and now() > b.sla_due_at) as sla_breached,
    count(*) filter (where b.reopened_count > 0) as reopened_reports,
    count(*) filter (where b.first_cleared_at is not null) as ever_cleared_reports,
    count(*) filter (where b.cleared_at >= now() - interval '7 days') as cleared_this_week,
    count(*) filter (where b.cleared_at >= now() - interval '14 days'
                       and b.cleared_at < now() - interval '7 days') as cleared_prev_week,
    count(*) filter (where b.status <> 'cleared'
                       and b.created_at < now() - make_interval(days => stale_after_days())) as stale_count
  from report_scope_base b
  group by grouping sets ((b.city_id), (b.city_id, b.zone_id))
  having grouping(b.zone_id) = 1 or b.zone_id is not null
)
select
  s.scope_key, s.city_id, s.zone_id,
  coalesce(m.open_count, 0) as open_count,
  m.median_hours_to_clear,
  coalesce(m.sla_breached, 0) as sla_breached,
  coalesce(m.reopened_reports, 0) as reopened_reports,
  coalesce(m.ever_cleared_reports, 0) as ever_cleared_reports,
  m.reopened_reports::numeric / nullif(m.ever_cleared_reports, 0) as reopen_rate,
  coalesce(m.cleared_this_week, 0) as cleared_this_week,
  coalesce(m.cleared_prev_week, 0) as cleared_prev_week,
  coalesce(m.stale_count, 0) as stale_count,
  (select count(*) from hotspot_cells h
   left join ward_zones wz on wz.ward_id = h.jurisdiction_id
   where h.is_black_spot and h.city_id = s.city_id
     and (s.zone_id is null or wz.zone_id = s.zone_id)) as black_spots,
  now() as refreshed_at
from dashboard_scopes s
left join m on m.scope_key = s.scope_key;

create unique index on scope_metrics (scope_key);

-- Reported vs cleared per day (India time), last 30 days, zero-filled.
create materialized view scope_daily as
with days as (
  select d::date as day
  from generate_series(india_today() - 29, india_today(), interval '1 day') d
),
ev as (
  select b.city_id, b.zone_id, (b.created_at at time zone 'Asia/Kolkata')::date as day, 1 as reported, 0 as cleared
  from report_scope_base b where b.created_at >= now() - interval '31 days'
  union all
  select b.city_id, b.zone_id, (b.cleared_at at time zone 'Asia/Kolkata')::date, 0, 1
  from report_scope_base b where b.cleared_at >= now() - interval '31 days'
),
agg as (
  select case when grouping(e.zone_id) = 1 then 'city:' || e.city_id else 'zone:' || e.zone_id end as scope_key,
         e.day, sum(e.reported)::int as reported, sum(e.cleared)::int as cleared
  from ev e
  group by grouping sets ((e.city_id, e.day), (e.city_id, e.zone_id, e.day))
  having grouping(e.zone_id) = 1 or e.zone_id is not null
)
select s.scope_key, d.day, coalesce(a.reported, 0) as reported, coalesce(a.cleared, 0) as cleared
from dashboard_scopes s
cross join days d
left join agg a on a.scope_key = s.scope_key and a.day = d.day;

create unique index on scope_daily (scope_key, day);

-- One row per scope per day, so each KPI can show its change over 7 days.
create table scope_metric_snapshots (
  scope_key text not null,
  day date not null,
  open_count bigint,
  median_hours_to_clear double precision,
  sla_breached bigint,
  reopen_rate numeric,
  black_spots bigint,
  captured_at timestamptz not null default now(),
  primary key (scope_key, day)
);
revoke all on scope_metric_snapshots from anon, authenticated;
alter table scope_metric_snapshots enable row level security;

-- ════════════════════════════════════════════
-- 7. REFRESH — pg_cron, every dashboard_refresh_minutes()
-- ════════════════════════════════════════════
-- Order matters: zones -> hotspots -> wards (black spots) -> totals.
create or replace function refresh_dashboard()
returns void
language plpgsql
security definer
set search_path = public, extensions
as $$
begin
  refresh materialized view concurrently ward_zones;
  refresh materialized view concurrently hotspot_cells;
  refresh materialized view concurrently ward_metrics;
  refresh materialized view concurrently scope_metrics;
  refresh materialized view concurrently scope_daily;

  insert into scope_metric_snapshots (scope_key, day, open_count, median_hours_to_clear, sla_breached, reopen_rate, black_spots)
  select scope_key, india_today(), open_count, median_hours_to_clear, sla_breached, reopen_rate, black_spots
  from scope_metrics
  on conflict (scope_key, day) do update set
    open_count = excluded.open_count,
    median_hours_to_clear = excluded.median_hours_to_clear,
    sla_breached = excluded.sla_breached,
    reopen_rate = excluded.reopen_rate,
    black_spots = excluded.black_spots,
    captured_at = now();

  delete from scope_metric_snapshots where day < india_today() - 400;
end $$;

create or replace function schedule_dashboard_refresh()
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_cron text := format('*/%s * * * *', dashboard_refresh_minutes());
begin
  perform cron.schedule('dashboard-refresh', v_cron, $cron$select public.refresh_dashboard()$cron$);
  return v_cron;
end $$;

revoke execute on function refresh_dashboard(), schedule_dashboard_refresh() from public, anon, authenticated;

do $$
begin
  create extension if not exists pg_cron;
  perform schedule_dashboard_refresh();
exception when others then
  raise notice 'pg_cron not scheduled: %', sqlerrm;
end $$;

-- First snapshot now, so trends start counting from today.
select refresh_dashboard();

-- ════════════════════════════════════════════
-- 8. WHAT THE DASHBOARD READS
-- ════════════════════════════════════════════
-- Materialised views and internal views: no API access at all.
revoke all on ward_zones, hotspot_cells, ward_metrics, scope_metrics, scope_daily,
              dashboard_scopes, report_scope_base
  from anon, authenticated;

-- Each view below runs as its owner (so it can read the closed views) and
-- filters to the CALLER's scope through the admin helpers. A user who is
-- not an admin gets no rows.
create view dashboard_ward_metrics with (security_barrier) as
select m.*
from ward_metrics m
where m.city_id = (select admin_city_id())
  and ((select admin_is_city()) or m.jurisdiction_id in (select admin_ward_ids()));

create view dashboard_hotspots with (security_barrier) as
select h.cell_id, h.city_id, h.jurisdiction_id, j.name as ward_name, j.zone as ward_zone,
       h.place, h.total_reports, h.recurrences, h.active_periods,
       h.first_report_at, h.last_report_at, h.worst_severity, h.open_count,
       h.dominant_category, h.is_black_spot, h.bins_loaded, h.nearest_bin_m,
       h.suggested_cause, h.suggestion_reason,
       coalesce(c.cause, 'unknown') as cause,
       (c.cell_id is not null) as cause_is_set,
       c.cause_note, c.set_at as cause_set_at,
       h.center_lat, h.center_lng, h.shape, h.report_ids
from hotspot_cells h
left join jurisdictions j on j.id = h.jurisdiction_id
left join hotspot_causes c on c.cell_id = h.cell_id
where h.city_id = (select admin_city_id())
  and ((select admin_is_city()) or h.jurisdiction_id in (select admin_ward_ids()));

-- Overview totals, with the newest snapshot at least 7 days old for the trend.
create view dashboard_overview with (security_barrier) as
select m.*,
       p.day as prev_day,
       p.open_count as prev_open_count,
       p.median_hours_to_clear as prev_median_hours_to_clear,
       p.sla_breached as prev_sla_breached,
       p.reopen_rate as prev_reopen_rate,
       p.black_spots as prev_black_spots
from scope_metrics m
left join lateral (
  select * from scope_metric_snapshots s
  where s.scope_key = m.scope_key and s.day <= india_today() - 7
  order by s.day desc
  limit 1
) p on true
where m.scope_key = (select admin_scope_key());

create view dashboard_daily with (security_barrier) as
select d.day, d.reported, d.cleared
from scope_daily d
where d.scope_key = (select admin_scope_key());

-- Reports with their ward. Runs as the CALLER: the reports RLS policies
-- decide. No worker columns, ever (see the publishing rules in the README).
create view dashboard_reports with (security_invoker = true) as
select r.id, r.city_id, r.lat, r.lng, r.photo_url, r.thumb_url, r.after_photo_url,
       r.category, r.severity, r.status, r.landmark, r.area_name,
       r.created_at, r.cleared_at, r.first_cleared_at, r.reopened_count, r.sla_due_at,
       r.photos_checked_at,
       (r.reopened_count > 0) as was_reopened,
       w.id as ward_id, w.name as ward_name, w.zone as ward_zone
from reports r
left join lateral (
  select j.id, j.name, j.zone
  from report_jurisdictions rj
  join jurisdictions j on j.id = rj.jurisdiction_id and j.level = 'ward'
  where rj.report_id = r.id
  order by j.id
  limit 1
) w on true
where r.moderation_status = 'approved';

revoke all on dashboard_ward_metrics, dashboard_hotspots, dashboard_overview, dashboard_daily, dashboard_reports
  from anon, authenticated;
grant select on dashboard_ward_metrics, dashboard_hotspots, dashboard_overview, dashboard_daily, dashboard_reports
  to authenticated;

-- Who am I on the dashboard? null = not an admin.
create or replace function my_dashboard_admin()
returns json
language sql
stable
security definer
set search_path = public
as $$
  select json_build_object(
    'name', a.name,
    'scope', a.scope,
    'scope_key', admin_scope_key(),
    'city', json_build_object('id', c.id, 'slug', c.slug, 'name', c.name,
                              'center_lat', c.center_lat, 'center_lng', c.center_lng,
                              'min_lat', c.min_lat, 'min_lng', c.min_lng, 'max_lat', c.max_lat, 'max_lng', c.max_lng),
    'zone', case when z.id is not null then json_build_object('id', z.id, 'name', z.name) end
  )
  from admins a
  join cities c on c.id = a.city_id
  left join jurisdictions z on z.id = a.zone_jurisdiction_id
  where a.auth_user_id = auth.uid();
$$;

-- The constants, so the UI's definitions never drift from the SQL.
create or replace function dashboard_settings()
returns json
language sql
stable
set search_path = public
as $$
  select json_build_object(
    'hex_cell_across_m', hex_cell_across_m(),
    'hotspot_window_days', hotspot_window_days(),
    'black_spot_min_recurrences', black_spot_min_recurrences(),
    'black_spot_min_active_months', black_spot_min_active_months(),
    'bin_far_m', bin_far_m(),
    'reopen_radius_m', reopen_radius_m(),
    'stale_after_days', stale_after_days(),
    'refresh_minutes', dashboard_refresh_minutes(),
    'sla_hours', (select json_object_agg(category, hours) from sla_rules)
  );
$$;

-- ════════════════════════════════════════════
-- 9. FACES AND NUMBER PLATES — the manual moderation step
-- ════════════════════════════════════════════
-- An admin checks a photo and, if it shows a face or a number plate, blurs
-- those areas in the browser. The blurred copy replaces the photo
-- everywhere the public sees it (map panel, before/after, community check),
-- and the original file is deleted from storage.
create table photo_redactions (
  id bigserial primary key,
  report_id uuid not null references reports (id) on delete cascade,
  which text not null check (which in ('photo', 'after')),
  original_url text not null,
  redacted_url text not null,
  redacted_by uuid references auth.users (id) default auth.uid(),
  created_at timestamptz not null default now()
);
create index photo_redactions_report_idx on photo_redactions (report_id);
revoke all on photo_redactions from anon, authenticated;
revoke usage, select on sequence photo_redactions_id_seq from anon, authenticated;
alter table photo_redactions enable row level security;

-- "Checked, nothing to blur."
create or replace function mark_photos_checked(p_report_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not admin_sees_report(p_report_id) then
    raise exception 'report_not_found' using errcode = 'PT404';
  end if;
  update reports set photos_checked_at = now() where id = p_report_id;
end $$;

-- Swap in the blurred copy. Returns the storage paths of the originals,
-- which the caller (and only the caller) may now delete.
create or replace function redact_report_photo(p_report_id uuid, p_which text, p_new_url text)
returns text[]
language plpgsql
security definer
set search_path = public
as $$
declare
  r reports;
  v_old text;
  v_paths text[] := '{}';
  v_prefix constant text := '/storage/v1/object/public/report-photos/';
begin
  if not admin_sees_report(p_report_id) then
    raise exception 'report_not_found' using errcode = 'PT404';
  end if;
  if p_new_url not like '%' || v_prefix || 'redacted/%' then
    raise exception 'photo_not_from_storage' using errcode = 'PT400';
  end if;

  select * into r from reports where id = p_report_id for update;

  if p_which = 'photo' then
    v_old := r.photo_url;
    update reports set photo_url = p_new_url, thumb_url = p_new_url, photos_checked_at = now()
    where id = r.id;
    insert into photo_redactions (report_id, which, original_url, redacted_url)
    values (r.id, 'photo', v_old, p_new_url);
    -- The small copy shows the same face: it goes too.
    if r.thumb_url is not null and r.thumb_url <> v_old then
      insert into photo_redactions (report_id, which, original_url, redacted_url)
      values (r.id, 'photo', r.thumb_url, p_new_url);
      v_paths := v_paths || split_part(r.thumb_url, v_prefix, 2);
    end if;
  elsif p_which = 'after' then
    v_old := r.after_photo_url;
    if v_old is null then
      raise exception 'no_after_photo' using errcode = 'PT400';
    end if;
    -- One clearance photo is shared by every report of the spot it cleared.
    update reports set after_photo_url = p_new_url where after_photo_url = v_old;
    update clearances set after_photo_url = p_new_url where after_photo_url = v_old;
    update route_items set proof_photo_url = p_new_url where proof_photo_url = v_old;
    update reports set photos_checked_at = now() where id = r.id;
    insert into photo_redactions (report_id, which, original_url, redacted_url)
    values (r.id, 'after', v_old, p_new_url);
  else
    raise exception 'which must be photo or after' using errcode = '22023';
  end if;

  if v_old like '%' || v_prefix || '%' then
    v_paths := split_part(v_old, v_prefix, 2) || v_paths;
  end if;
  return v_paths;
end $$;

-- Storage: admins upload blurred copies under redacted/, and may delete
-- only originals they themselves replaced.
create or replace function admin_may_remove_photo(p_name text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from photo_redactions pr
    where pr.redacted_by = auth.uid()
      and split_part(pr.original_url, '/storage/v1/object/public/report-photos/', 2) = p_name);
$$;

create policy "dashboard admins upload blurred photos"
on storage.objects for insert to authenticated
with check (bucket_id = 'report-photos'
            and (storage.foldername(name))[1] = 'redacted'
            and public.admin_city_id() is not null);

create policy "dashboard admins see originals they replaced"
on storage.objects for select to authenticated
using (bucket_id = 'report-photos' and public.admin_may_remove_photo(name));

create policy "dashboard admins delete originals they replaced"
on storage.objects for delete to authenticated
using (bucket_id = 'report-photos' and public.admin_may_remove_photo(name));

-- ════════════════════════════════════════════
-- 10. FUNCTION ACCESS
-- ════════════════════════════════════════════
revoke execute on function admin_city_id(), admin_is_city(), admin_scope_key(), admin_ward_ids(),
  admin_sees_report(uuid), admin_can_see_cell(text), admin_may_remove_photo(text),
  set_hotspot_cause(text, text, text), explore_report_clusters(int),
  my_dashboard_admin(), dashboard_settings(), mark_photos_checked(uuid), redact_report_photo(uuid, text, text)
  from public, anon;
-- Helpers must stay callable inside policies and views evaluated as authenticated.
grant execute on function admin_city_id(), admin_is_city(), admin_scope_key(), admin_ward_ids(),
  admin_sees_report(uuid), admin_can_see_cell(text), admin_may_remove_photo(text),
  set_hotspot_cause(text, text, text), explore_report_clusters(int),
  my_dashboard_admin(), dashboard_settings(), mark_photos_checked(uuid), redact_report_photo(uuid, text, text)
  to authenticated;

-- Admin tooling (scripts/ops_accounts.mjs) and facility imports run as service_role.
grant select, insert, update, delete on admins, facilities to service_role;
grant usage, select on sequence facilities_id_seq to service_role;
grant select on sla_rules, hotspot_causes to service_role;

reset search_path;
