-- ============================================================
-- ADMINISTRATIVE HIERARCHY, VEHICLE AND CONTRACTOR REGISTRY,
-- MISSED-COLLECTION REPORTS, and COLLECTION PERFORMANCE.
--
-- Design principle: in documented Indian municipal tracking failures the
-- fraud was in the registry and the billing, not the GPS — vehicles billed
-- that did not exist, were the wrong class, or never left the depot. This
-- makes a fleet VERIFIABLE with zero GPS hardware:
--   * one plate per city (normalised, so "DL 1C-AB 1234" can't be billed twice
--     as "DL1CAB1234"), vehicle class shown next to every plate;
--   * "the van didn't come" reports from residents no contractor controls;
--   * performance per CONTRACTOR and per VEHICLE, with ghost vehicles —
--     registered, active, zero recorded activity — as the headline.
--
-- DIGNITY RULE: nothing here aggregates by named person. There is no
-- worker-level performance view, leaderboard or ranking.
-- Constants: 20261126000031_registry_tuning.sql.
-- ============================================================
set search_path = public, extensions;

-- ════════════════════════════════════════════
-- 1. HIERARCHY: state → district → block → ulb → zone → ward
-- ════════════════════════════════════════════
alter table jurisdictions drop constraint jurisdictions_level_check;
alter table jurisdictions add constraint jurisdictions_level_check
  check (level in ('state', 'district', 'block', 'ulb', 'zone', 'ward', 'assembly', 'parliament'));

-- Closure table: every (ancestor, descendant) pair, each node with itself at
-- depth 0. "All reports in this district" is one join at any depth; nothing
-- walks the tree at query time.
create table jurisdiction_tree (
  ancestor_id   bigint references jurisdictions (id) on delete cascade,
  descendant_id bigint references jurisdictions (id) on delete cascade,
  depth int not null,
  primary key (ancestor_id, descendant_id)
);
create index jt_descendant_idx on jurisdiction_tree (descendant_id);
alter table jurisdiction_tree enable row level security;
revoke all on jurisdiction_tree from anon, authenticated;

-- The only place the tree is walked. Run after any boundary import
-- (scripts/import_boundaries.py does). Depth is capped so a mistaken cycle
-- in parent_id cannot loop forever.
create or replace function rebuild_jurisdiction_tree()
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  v_rows int;
begin
  delete from jurisdiction_tree;
  insert into jurisdiction_tree (ancestor_id, descendant_id, depth)
  with recursive up as (
    select id as descendant_id, id as ancestor_id, 0 as depth from jurisdictions
    union all
    select u.descendant_id, j.parent_id, u.depth + 1
    from up u
    join jurisdictions j on j.id = u.ancestor_id
    where j.parent_id is not null and u.depth < 12
  )
  select distinct on (ancestor_id, descendant_id) ancestor_id, descendant_id, depth
  from up
  order by ancestor_id, descendant_id, depth;
  get diagnostics v_rows = row_count;
  return v_rows;
end $$;

-- Parent for each child of one level: the parent-level area containing a
-- point inside the child. Only fills parents not yet set.
create or replace function link_parents_spatially(p_city_id int, p_child_level text, p_parent_level text)
returns int
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_rows int;
begin
  update jurisdictions c set parent_id = (
    select p.id from jurisdictions p
    where p.city_id = c.city_id and p.level = p_parent_level and p.geom is not null
      and ST_Intersects(p.geom, ST_PointOnSurface(c.geom))
    order by p.id limit 1)
  where c.city_id = p_city_id and c.level = p_child_level
    and c.geom is not null and c.parent_id is null;
  get diagnostics v_rows = row_count;
  return v_rows;
end $$;

-- No ULB boundaries are loaded yet, but every ward and zone already names
-- its authority (MCD, NDMC, Cantt, BMC…). This makes one ULB per authority
-- (its area = the union of its wards) and hangs unparented zones and wards
-- under it. Safe to run again.
create or replace function derive_ulbs_from_authority(p_city_id int)
returns int
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_rows int;
begin
  insert into jurisdictions (level, code, name, authority, city_id, geom)
  select 'ulb', w.authority, w.authority, w.authority, p_city_id,
         ST_Multi(ST_CollectionExtract(ST_Union(ST_MakeValid(w.geom)), 3))
  from jurisdictions w
  where w.city_id = p_city_id and w.level = 'ward' and w.authority is not null and w.geom is not null
  group by w.authority
  on conflict (city_id, level, code) do update set geom = excluded.geom;
  get diagnostics v_rows = row_count;

  update jurisdictions c set parent_id = u.id
  from jurisdictions u
  where c.city_id = p_city_id and c.level in ('zone', 'ward') and c.parent_id is null
    and u.city_id = p_city_id and u.level = 'ulb' and u.code = c.authority;
  return v_rows;
end $$;

-- ---- import: link each feature to its parent ---------------------------
-- p_parent_code given: that parent (by level + code in the city).
-- p_parent_level only: the parent-level area containing the feature.
drop function if exists import_jurisdiction(text, text, text, text, text, int, text, double precision);
create function import_jurisdiction(
  p_level text, p_code text, p_name text, p_zone text, p_authority text,
  p_city_id int, p_geojson text, p_tolerance double precision,
  p_parent_level text default null, p_parent_code text default null)
returns text
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  g geometry;
  v_inserted boolean;
  v_parent bigint;
begin
  g := ST_SetSRID(ST_GeomFromGeoJSON(p_geojson), 4326);
  if not ST_IsValid(g) then
    return 'invalid: ' || ST_IsValidReason(g);
  end if;

  g := ST_SimplifyPreserveTopology(g, p_tolerance);
  if not ST_IsValid(g) then g := ST_MakeValid(g); end if;
  g := ST_Multi(ST_CollectionExtract(g, 3));
  if g is null or ST_IsEmpty(g) then
    return 'invalid: empty after simplifying';
  end if;

  if p_parent_level is not null then
    if nullif(btrim(p_parent_code), '') is not null then
      select id into v_parent from jurisdictions
      where level = p_parent_level and code = btrim(p_parent_code)
        and (city_id = p_city_id or city_id is null)
      order by (city_id = p_city_id) desc nulls last
      limit 1;
    else
      select id into v_parent from jurisdictions
      where level = p_parent_level and (city_id = p_city_id or city_id is null)
        and geom is not null and ST_Intersects(geom, ST_PointOnSurface(g))
      order by (city_id = p_city_id) desc nulls last, id
      limit 1;
    end if;
  end if;

  insert into jurisdictions (level, code, name, zone, authority, city_id, geom, parent_id)
  values (p_level, p_code, p_name, p_zone, p_authority, p_city_id, g, v_parent)
  on conflict (city_id, level, code) do update set
    name = excluded.name, zone = excluded.zone, authority = excluded.authority, geom = excluded.geom,
    parent_id = coalesce(excluded.parent_id, jurisdictions.parent_id)
  returning (xmax = 0) into v_inserted;

  return case when v_inserted then 'inserted' else 'updated' end
      || case when p_parent_level is not null and v_parent is null then ' (no parent found)' else '' end;
exception when others then
  return 'error: ' || sqlerrm;
end $$;

-- ---- reports carry their hierarchy, resolved once at write time --------
alter table reports
  add column ward_id bigint references jurisdictions (id),
  add column zone_id bigint references jurisdictions (id),
  add column ulb_id bigint references jurisdictions (id),
  add column district_id bigint references jurisdictions (id);
create index reports_ward_created_idx on reports (ward_id, created_at desc);
create index reports_zone_idx on reports (zone_id);
create index reports_ulb_idx on reports (ulb_id);
create index reports_district_idx on reports (district_id);

-- Ward = the ward polygon containing the point; everything above it comes
-- from the closure table, falling back to a containing polygon of that level
-- when the ward has no parent chain yet.
create or replace function hierarchy_for_point(p_city_id int, p_lat double precision, p_lng double precision)
returns table (ward_id bigint, zone_id bigint, ulb_id bigint, district_id bigint)
language sql
stable
security definer
set search_path = public, extensions
as $$
  with here as (
    select j.id, j.level, j.city_id from jurisdictions_at(p_lat, p_lng) j
  ),
  w as (
    select id from here where level = 'ward'
    order by (city_id is not distinct from p_city_id) desc, id limit 1
  ),
  up as (
    select a.id, a.level, t.depth from jurisdiction_tree t
    join jurisdictions a on a.id = t.ancestor_id
    where t.descendant_id = (select id from w)
  )
  select
    (select id from w),
    coalesce((select id from up where level = 'zone' order by depth limit 1),
             (select id from here where level = 'zone' and (city_id is null or city_id = p_city_id) order by id limit 1)),
    coalesce((select id from up where level = 'ulb' order by depth limit 1),
             (select id from here where level = 'ulb' and (city_id is null or city_id = p_city_id) order by id limit 1)),
    coalesce((select id from up where level = 'district' order by depth limit 1),
             (select id from here where level = 'district' order by id limit 1));
$$;

create or replace function reports_set_hierarchy()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  select h.ward_id, h.zone_id, h.ulb_id, h.district_id
  into new.ward_id, new.zone_id, new.ulb_id, new.district_id
  from hierarchy_for_point(new.city_id, new.lat, new.lng) h;
  return new;
end $$;

-- Before insert, next to the after-insert report_jurisdictions link: the
-- row is written once, already carrying its ward / zone / ULB / district.
create trigger reports_set_hierarchy
before insert on reports
for each row execute function reports_set_hierarchy();

-- After a boundary import changes the tree: re-resolve stored reports.
create or replace function refresh_report_hierarchy(p_city_id int default null)
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  v_rows int;
begin
  update reports r set (ward_id, zone_id, ulb_id, district_id) = (
    select h.ward_id, h.zone_id, h.ulb_id, h.district_id from hierarchy_for_point(r.city_id, r.lat, r.lng) h)
  where p_city_id is null or r.city_id = p_city_id;
  get diagnostics v_rows = row_count;
  return v_rows;
end $$;

-- ---- backfill the hierarchy that the data already implies --------------
-- Mumbai-style cities: wards sit inside imported zones.
select link_parents_spatially(c.id, 'ward', 'zone')
from cities c
where exists (select 1 from jurisdictions z where z.city_id = c.id and z.level = 'zone');
-- Every city: ULBs from the authority column; zones and remaining wards under them.
select derive_ulbs_from_authority(c.id)
from cities c
where exists (select 1 from jurisdictions w where w.city_id = c.id and w.level = 'ward' and w.authority is not null);
select rebuild_jurisdiction_tree();
select refresh_report_hierarchy(null);

-- ════════════════════════════════════════════
-- 2. ROLLUPS MOVE ONTO THE TREE (dashboard, office, admin scope)
-- ════════════════════════════════════════════
create or replace function admin_ward_ids() returns setof bigint
language sql stable security definer set search_path = public as $$
  select w.id
  from admins a
  join jurisdictions w on w.city_id = a.city_id and w.level = 'ward'
  where a.auth_user_id = auth.uid()
    and (a.scope = 'city'
         or exists (select 1 from jurisdiction_tree t
                    where t.ancestor_id = a.zone_jurisdiction_id and t.descendant_id = w.id));
$$;

create or replace function office_ward_ids(p_office_id int) returns setof bigint
language sql stable security definer set search_path = public as $$
  select w.id
  from offices o
  join jurisdictions w on w.city_id = o.city_id and w.level = 'ward'
  where o.id = p_office_id
    and (o.zone_jurisdiction_id is null
         or exists (select 1 from jurisdiction_tree t
                    where t.ancestor_id = o.zone_jurisdiction_id and t.descendant_id = w.id));
$$;

-- The dashboard's city / zone totals now read the denormalised columns.
create or replace view report_scope_base as
select r.id, r.city_id, r.status, r.created_at, r.cleared_at, r.first_cleared_at,
       r.reopened_count, r.sla_due_at, r.ward_id, r.zone_id
from reports r
where r.moderation_status = 'approved' and r.city_id is not null;

drop view dashboard_overview;
drop materialized view scope_metrics;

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
   where h.is_black_spot and h.city_id = s.city_id
     and (s.zone_id is null
          or exists (select 1 from jurisdiction_tree t
                     where t.ancestor_id = s.zone_id and t.descendant_id = h.jurisdiction_id))) as black_spots,
  now() as refreshed_at
from dashboard_scopes s
left join m on m.scope_key = s.scope_key;

create unique index on scope_metrics (scope_key);
revoke all on scope_metrics from anon, authenticated;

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
revoke all on dashboard_overview from anon, authenticated;
grant select on dashboard_overview to authenticated;

-- The spatial ward→zone view is replaced by the tree.
create or replace function refresh_dashboard()
returns void
language plpgsql
security definer
set search_path = public, extensions
as $$
begin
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
drop materialized view ward_zones;

-- ════════════════════════════════════════════
-- 3. CONTRACTORS — the accountable party for a set of wards
-- ════════════════════════════════════════════
create table contractors (
  id serial primary key,
  city_id int references cities (id),
  name text not null check (char_length(name) between 1 and 120),
  contact_person text,
  phone text,
  contract_ref text,              -- the municipal contract or tender number
  contract_start date,
  contract_end date,
  is_active boolean default true,
  created_at timestamptz default now(),
  check (contract_end is null or contract_start is null or contract_end >= contract_start)
);
create index contractors_city_idx on contractors (city_id);
create unique index contractors_city_name_idx on contractors (city_id, lower(name));

-- Wards (or whole zones: they expand to wards through the tree).
create table contractor_areas (
  contractor_id int references contractors (id) on delete cascade,
  jurisdiction_id bigint references jurisdictions (id),
  primary key (contractor_id, jurisdiction_id)
);
create index contractor_areas_jur_idx on contractor_areas (jurisdiction_id);

-- ════════════════════════════════════════════
-- 4. VEHICLE REGISTRY — the existing vehicles table, extended
-- ════════════════════════════════════════════
-- `vehicles` already drives the /route/<code> driver sheets, so it is
-- extended rather than recreated. `code` stays the driver page's key and is
-- now generated for new vehicles.
alter table vehicles
  add column contractor_id int references contractors (id),
  add column registration_number text,
  add column vehicle_class text check (vehicle_class in
    ('auto_tipper', 'compactor', 'tipper_truck', 'tractor_trailer',
     'sweeping_machine', 'e_rickshaw', 'other')),
  add column capacity_kg int check (capacity_kg > 0),
  add column fuel text check (fuel in ('diesel', 'cng', 'electric', 'other')),
  add column gps_device_id text,             -- null until hardware is fitted
  add column commissioned_on date,
  -- Written by GPS ingestion (Module 2) once it exists; null until then.
  add column last_gps_at timestamptz,
  add column created_at timestamptz not null default now();
alter table vehicles alter column code set default replace(gen_random_uuid()::text, '-', '');

update vehicles set
  registration_number = coalesce(registration_number, normalize_plate(code)),
  vehicle_class = coalesce(vehicle_class, 'other');
alter table vehicles
  alter column registration_number set not null,
  alter column vehicle_class set not null,
  add column plate_format_ok boolean generated always as (plate_format_ok(registration_number)) stored,
  -- Deliberate: one plate cannot be billed twice in a city.
  add constraint vehicles_city_registration_key unique (city_id, registration_number);
create index vehicles_contractor_idx on vehicles (contractor_id);

create or replace function vehicles_normalize()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.registration_number := normalize_plate(new.registration_number);
  if new.registration_number is null then
    raise exception 'registration_number is required' using errcode = '23502';
  end if;
  new.gps_device_id := nullif(btrim(new.gps_device_id), '');
  if new.contractor_id is not null
     and not exists (select 1 from contractors c where c.id = new.contractor_id and c.city_id is not distinct from new.city_id) then
    raise exception 'contractor must be in the same city' using errcode = '23514';
  end if;
  return new;
end $$;

create trigger vehicles_normalize
before insert or update on vehicles
for each row execute function vehicles_normalize();

create table vehicle_areas (
  vehicle_id int references vehicles (id) on delete cascade,
  jurisdiction_id bigint references jurisdictions (id),
  shift text check (shift in ('morning', 'afternoon', 'night')) default 'morning',
  primary key (vehicle_id, jurisdiction_id, shift)
);
create index vehicle_areas_jur_idx on vehicle_areas (jurisdiction_id);

-- The route-sheet ward of existing vehicles becomes their registry area.
insert into vehicle_areas (vehicle_id, jurisdiction_id)
select id, jurisdiction_id from vehicles where jurisdiction_id is not null
on conflict do nothing;

-- ════════════════════════════════════════════
-- 5. DAILY DRIVER → VEHICLE ASSIGNMENT (replaces workers.vehicle_code)
-- ════════════════════════════════════════════
alter table workers drop column vehicle_code;

create table vehicle_assignments (
  id bigserial primary key,
  vehicle_id int references vehicles (id) on delete cascade,
  worker_id uuid references workers (id) on delete cascade,
  assigned_date date not null,
  shift text default 'morning' check (shift in ('morning', 'afternoon', 'night')),
  assigned_by uuid,
  created_at timestamptz default now(),
  unique (vehicle_id, assigned_date, shift)
);
create index vehicle_assignments_worker_date_idx on vehicle_assignments (worker_id, assigned_date);
create index vehicle_assignments_date_idx on vehicle_assignments (assigned_date);

create or replace function vehicle_assignments_stamp()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.assigned_by := auth.uid();
  return new;
end $$;
create trigger vehicle_assignments_stamp
before insert or update on vehicle_assignments
for each row execute function vehicle_assignments_stamp();

-- A worker's wards ON A DAY: the wards of the vehicle(s) assigned to them
-- that day (for that shift), or — when nobody filled in assignments — their
-- standing worker_areas, so they can always still work.
create or replace function worker_ward_ids(p_worker_id uuid, p_date date)
returns setof bigint
language sql
stable
security definer
set search_path = public
as $$
  with assigned as (
    select va.jurisdiction_id
    from vehicle_assignments a
    join vehicles v on v.id = a.vehicle_id and v.is_active
    join vehicle_areas va on va.vehicle_id = a.vehicle_id and va.shift = a.shift
    where a.worker_id = p_worker_id and a.assigned_date = p_date
  )
  select jurisdiction_id from assigned
  union
  select wa.jurisdiction_id from worker_areas wa
  where wa.worker_id = p_worker_id and not exists (select 1 from assigned);
$$;

-- Every worker policy (reports, clearances, wards) goes through this.
create or replace function my_ward_ids() returns setof bigint
language sql stable security definer set search_path = public as $$
  select worker_ward_ids(my_worker_id(), india_today());
$$;

-- The pushes follow the same rule.
create or replace function push_digest_targets()
returns table (worker_id uuid, open_count int)
language sql
stable
security definer
set search_path = public
as $$
  select w.id, count(distinct coalesce(r.spot_id, r.id))::int
  from workers w
  join offices o on o.id = w.office_id and o.is_active
  join reports r on r.status <> 'cleared' and r.moderation_status = 'approved'
  left join report_assignments ra on ra.report_id = r.id
  where w.is_active
    and (ra.worker_id = w.id
         or (ra.report_id is null and exists (
               select 1 from report_jurisdictions rj
               where rj.report_id = r.id
                 and rj.jurisdiction_id in (select worker_ward_ids(w.id, india_today())))))
  group by w.id;
$$;

create or replace function push_severe_targets(p_report_id uuid)
returns table (worker_id uuid)
language sql
stable
security definer
set search_path = public
as $$
  select distinct w.id
  from workers w
  join offices o on o.id = w.office_id and o.is_active
  where w.is_active
    and (
      exists (select 1 from report_assignments ra where ra.report_id = p_report_id and ra.worker_id = w.id)
      or (not exists (select 1 from report_assignments ra where ra.report_id = p_report_id)
          and exists (select 1 from report_jurisdictions rj
                      where rj.report_id = p_report_id
                        and rj.jurisdiction_id in (select worker_ward_ids(w.id, india_today()))))
    );
$$;

-- The worker app header: today's vehicle(s), plate and class.
create or replace function my_vehicle_today()
returns json
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(json_agg(json_build_object(
           'registration_number', v.registration_number, 'vehicle_class', v.vehicle_class, 'shift', a.shift)
           order by a.shift), '[]'::json)
  from vehicle_assignments a
  join vehicles v on v.id = a.vehicle_id
  where a.worker_id = my_worker_id() and a.assigned_date = india_today();
$$;

-- ════════════════════════════════════════════
-- 6. MISSED COLLECTIONS — "the van didn't come today"
-- ════════════════════════════════════════════
-- The independent check on whether collection happened, from people no
-- contractor controls, with zero hardware. A tap, a location and a date.
create table missed_collections (
  id uuid primary key default gen_random_uuid(),
  city_id int references cities (id),
  ward_id bigint references jurisdictions (id),
  lat double precision not null,
  lng double precision not null,
  for_date date not null default current_date,
  fingerprint text check (char_length(fingerprint) between 8 and 64),
  created_at timestamptz default now(),
  unique (fingerprint, ward_id, for_date)
);
create index missed_collections_ward_date_idx on missed_collections (ward_id, for_date);
create index missed_collections_fp_created_idx on missed_collections (fingerprint, created_at);
alter table missed_collections enable row level security;
revoke all on missed_collections from anon, authenticated;

-- The only way in. Today or yesterday (India time) only; inside an active
-- city's wards; one per device per ward per day, and a daily cap per device.
create or replace function report_missed_collection(
  p_lat double precision, p_lng double precision, p_for_date date, p_fingerprint text)
returns json
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_city int;
  v_ward bigint;
  v_ward_name text;
  v_today date := india_today();
  v_day_start timestamptz := v_today::timestamp at time zone 'Asia/Kolkata';
  v_count int;
begin
  if p_fingerprint is null or char_length(p_fingerprint) not between 8 and 64 then
    raise exception 'fingerprint is required' using errcode = '22023';
  end if;
  if p_for_date is null or p_for_date not in (v_today, v_today - 1) then
    raise exception 'date_not_allowed' using errcode = 'PT422', detail = 'Only today or yesterday.';
  end if;

  select c.id into v_city from cities c
  where c.is_active and c.min_lat is not null
    and p_lat between c.min_lat - 0.02 and c.max_lat + 0.02
    and p_lng between c.min_lng - 0.02 and c.max_lng + 0.02
  order by c.id limit 1;
  if v_city is not null then
    select h.ward_id into v_ward from hierarchy_for_point(v_city, p_lat, p_lng) h;
  end if;
  if v_ward is null then
    raise exception 'outside_wards' using errcode = 'PT422', detail = 'This place is not inside a ward we cover.';
  end if;
  select name into v_ward_name from jurisdictions where id = v_ward;

  perform pg_advisory_xact_lock(hashtext('missed:' || p_fingerprint));
  if exists (select 1 from missed_collections
             where fingerprint = p_fingerprint and ward_id = v_ward and for_date = p_for_date) then
    return json_build_object('status', 'already_reported', 'ward_name', v_ward_name, 'for_date', p_for_date);
  end if;
  select count(*) into v_count from missed_collections
  where fingerprint = p_fingerprint and created_at >= v_day_start;
  if v_count >= missed_collection_daily_limit() then
    raise exception 'daily_limit_reached' using errcode = 'PT429';
  end if;

  insert into missed_collections (city_id, ward_id, lat, lng, for_date, fingerprint)
  values (v_city, v_ward, p_lat, p_lng, p_for_date, p_fingerprint);
  return json_build_object('status', 'recorded', 'ward_name', v_ward_name, 'for_date', p_for_date);
end $$;

-- ════════════════════════════════════════════
-- 7. PERFORMANCE — by CONTRACTOR and by VEHICLE, never by person
-- ════════════════════════════════════════════
-- Recorded activity of a vehicle: a clearance by a worker assigned to it
-- that day (not rejected), a van route-sheet clearing (not rejected by the
-- community), or a GPS ping (Module 2). No activity in the period on an
-- active, registered vehicle = a GHOST: idle, misassigned, or not real.
create view vehicle_activity as
select a.vehicle_id, c.captured_at as at
from clearances c
join vehicle_assignments a
  on a.worker_id = c.worker_id and a.assigned_date = (c.captured_at at time zone 'Asia/Kolkata')::date
where c.review_status <> 'rejected'
union all
select ri.vehicle_id, ri.completed_at
from route_items ri
where ri.state = 'done' and ri.verification is distinct from 'rejected' and ri.completed_at is not null
union all
select v.id, v.last_gps_at from vehicles v where v.last_gps_at is not null;

create materialized view vehicle_performance as
with period as (
  select now() - make_interval(days => performance_period_days()) as since,
         india_today() - (performance_period_days() - 1) as since_day
),
act as (
  select va.vehicle_id,
         count(*) filter (where va.at >= (select since from period)) as activity_count,
         max(va.at) as last_active_at
  from vehicle_activity va
  group by va.vehicle_id
),
wards as (
  select distinct vehicle_id, jurisdiction_id as ward_id from vehicle_areas
)
select
  v.id as vehicle_id, v.city_id, v.contractor_id,
  v.registration_number, v.vehicle_class, v.plate_format_ok,
  (v.gps_device_id is not null) as gps_fitted,
  v.is_active,
  (select count(*) from wards w where w.vehicle_id = v.id) as wards_covered,
  rp.reports_in_area, rp.cleared_count, rp.median_hours_to_clear, rp.reopen_rate, rp.sla_breach_count,
  (select count(*) from missed_collections m
   where m.ward_id in (select w.ward_id from wards w where w.vehicle_id = v.id)
     and m.for_date >= (select since_day from period)) as missed_collection_reports,
  coalesce(a.activity_count, 0) as activity_count,
  a.last_active_at,
  coalesce(a.activity_count, 0) > 0 as active_in_period,
  (v.is_active and coalesce(a.activity_count, 0) = 0) as is_ghost,
  now() as refreshed_at
from vehicles v
left join act a on a.vehicle_id = v.id
left join lateral (
  select
    count(*) as reports_in_area,
    count(*) filter (where r.status = 'cleared') as cleared_count,
    percentile_cont(0.5) within group (order by extract(epoch from (r.cleared_at - r.created_at)) / 3600)
      filter (where r.cleared_at is not null) as median_hours_to_clear,
    count(*) filter (where r.reopened_count > 0)::numeric
      / nullif(count(*) filter (where r.first_cleared_at is not null), 0) as reopen_rate,
    count(*) filter (where (r.status <> 'cleared' and now() > r.sla_due_at)
                        or r.cleared_at > r.sla_due_at) as sla_breach_count
  from reports r
  where r.moderation_status = 'approved'
    and r.created_at >= (select since from period)
    and r.ward_id in (select w.ward_id from wards w where w.vehicle_id = v.id)
) rp on true;

create unique index on vehicle_performance (vehicle_id);
create index vehicle_performance_city_idx on vehicle_performance (city_id);

create materialized view contractor_performance as
with period as (
  select now() - make_interval(days => performance_period_days()) as since,
         india_today() - (performance_period_days() - 1) as since_day
),
-- A contractor area may be a ward or a whole zone; the tree expands it.
cwards as (
  select distinct ca.contractor_id, t.descendant_id as ward_id
  from contractor_areas ca
  join jurisdiction_tree t on t.ancestor_id = ca.jurisdiction_id
  join jurisdictions w on w.id = t.descendant_id and w.level = 'ward'
)
select
  c.id as contractor_id, c.city_id,
  performance_period_days() as period_days,
  (select count(*) from cwards w where w.contractor_id = c.id) as wards_covered,
  rp.reports_in_area, rp.cleared_count, rp.median_hours_to_clear, rp.reopen_rate, rp.sla_breach_count,
  (select count(*) from missed_collections m
   where m.ward_id in (select w.ward_id from cwards w where w.contractor_id = c.id)
     and m.for_date >= (select since_day from period)) as missed_collection_reports,
  (select count(*) from vehicle_performance vp where vp.contractor_id = c.id and vp.is_active and vp.active_in_period) as active_vehicles,
  (select count(*) from vehicle_performance vp where vp.contractor_id = c.id and vp.is_active) as registered_vehicles,
  (select count(*) from vehicle_performance vp where vp.contractor_id = c.id and vp.is_ghost) as ghost_vehicle_count,
  now() as refreshed_at
from contractors c
left join lateral (
  select
    count(*) as reports_in_area,
    count(*) filter (where r.status = 'cleared') as cleared_count,
    percentile_cont(0.5) within group (order by extract(epoch from (r.cleared_at - r.created_at)) / 3600)
      filter (where r.cleared_at is not null) as median_hours_to_clear,
    count(*) filter (where r.reopened_count > 0)::numeric
      / nullif(count(*) filter (where r.first_cleared_at is not null), 0) as reopen_rate,
    count(*) filter (where (r.status <> 'cleared' and now() > r.sla_due_at)
                        or r.cleared_at > r.sla_due_at) as sla_breach_count
  from reports r
  where r.moderation_status = 'approved'
    and r.created_at >= (select since from period)
    and r.ward_id in (select w.ward_id from cwards w where w.contractor_id = c.id)
) rp on true;

create unique index on contractor_performance (contractor_id);

-- Vehicles first: contractors count their ghosts.
create or replace function refresh_registry_performance()
returns void
language plpgsql
security definer
set search_path = public, extensions
as $$
begin
  refresh materialized view concurrently vehicle_performance;
  refresh materialized view concurrently contractor_performance;
end $$;

create or replace function schedule_registry_refresh()
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_cron text := format('*/%s * * * *', registry_refresh_minutes());
begin
  perform cron.schedule('registry-refresh', v_cron, $cron$select public.refresh_registry_performance()$cron$);
  return v_cron;
end $$;

do $$
begin
  perform schedule_registry_refresh();
exception when others then
  raise notice 'pg_cron not scheduled: %', sqlerrm;
end $$;

-- ════════════════════════════════════════════
-- 8. ACCESS
-- ════════════════════════════════════════════
-- Registry and performance are CITY-level (contracts are signed by the
-- city / ULB): city-scope admins read and write them. A zone admin sees only
-- the vehicles serving their zone, for the Assignments day view.
create or replace function admin_vehicle_ids() returns setof int
language sql stable security definer set search_path = public as $$
  select v.id
  from vehicles v
  join admins a on a.auth_user_id = auth.uid() and a.city_id = v.city_id
  where a.scope = 'city'
     or exists (select 1 from vehicle_areas va
                join jurisdiction_tree t on t.descendant_id = va.jurisdiction_id
                where va.vehicle_id = v.id and t.ancestor_id = a.zone_jurisdiction_id);
$$;

-- Workers an admin may put on a vehicle: city admins every worker in the
-- city; zone admins the workers of offices inside their zone.
create or replace function admin_worker_ids() returns setof uuid
language sql stable security definer set search_path = public as $$
  select w.id
  from workers w
  join offices o on o.id = w.office_id and o.is_active
  join admins a on a.auth_user_id = auth.uid() and a.city_id = o.city_id
  where w.is_active
    and (a.scope = 'city'
         or (o.zone_jurisdiction_id is not null
             and exists (select 1 from jurisdiction_tree t
                         where t.ancestor_id = a.zone_jurisdiction_id and t.descendant_id = o.zone_jurisdiction_id)));
$$;

create or replace function admin_owns_city_registry() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select scope = 'city' from admins where auth_user_id = auth.uid()), false);
$$;

-- A ward or zone in the admin's city (for contractor areas).
create or replace function jurisdiction_in_admin_city(p_id bigint) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from jurisdictions j
                 where j.id = p_id and j.level in ('ward', 'zone') and j.city_id = admin_city_id());
$$;

-- Names only, for the assignment dropdown. Not a performance view.
create or replace function assignable_workers()
returns table (id uuid, name text, office_name text)
language sql
stable
security definer
set search_path = public
as $$
  select w.id, w.name, o.name
  from workers w join offices o on o.id = w.office_id
  where w.id in (select admin_worker_ids())
  order by o.name, w.name;
$$;

revoke all on contractors, contractor_areas, vehicles, vehicle_areas, vehicle_assignments
  from anon, authenticated;
revoke usage, select on sequence contractors_id_seq, vehicle_assignments_id_seq from anon, authenticated;
alter table contractors enable row level security;
alter table contractor_areas enable row level security;
alter table vehicle_areas enable row level security;
alter table vehicle_assignments enable row level security;
-- (vehicles already has RLS on, no policies: the driver page goes through functions.)

-- ---- contractors ----
grant select, insert (city_id, name, contact_person, phone, contract_ref, contract_start, contract_end, is_active),
  update (name, contact_person, phone, contract_ref, contract_start, contract_end, is_active)
  on contractors to authenticated;
grant usage on sequence contractors_id_seq to authenticated;
create policy "city admin reads contractors" on contractors
  for select to authenticated using (city_id = (select admin_city_id()) and (select admin_owns_city_registry()));
create policy "city admin adds contractors" on contractors
  for insert to authenticated with check (city_id = (select admin_city_id()) and (select admin_owns_city_registry()));
create policy "city admin edits contractors" on contractors
  for update to authenticated
  using (city_id = (select admin_city_id()) and (select admin_owns_city_registry()))
  with check (city_id = (select admin_city_id()) and (select admin_owns_city_registry()));

grant select, insert, delete on contractor_areas to authenticated;
create policy "city admin reads contractor areas" on contractor_areas
  for select to authenticated
  using (contractor_id in (select id from contractors));
create policy "city admin sets contractor areas" on contractor_areas
  for insert to authenticated
  with check (contractor_id in (select id from contractors) and jurisdiction_in_admin_city(jurisdiction_id));
create policy "city admin removes contractor areas" on contractor_areas
  for delete to authenticated
  using (contractor_id in (select id from contractors));

-- ---- vehicles: no driver name / phone / route code for admins ----
grant select (id, city_id, contractor_id, registration_number, vehicle_class, capacity_kg, fuel,
              gps_device_id, commissioned_on, is_active, created_at, plate_format_ok, last_gps_at)
  on vehicles to authenticated;
grant insert (city_id, contractor_id, registration_number, vehicle_class, capacity_kg, fuel,
              gps_device_id, commissioned_on, is_active),
      update (contractor_id, registration_number, vehicle_class, capacity_kg, fuel,
              gps_device_id, commissioned_on, is_active)
  on vehicles to authenticated;
grant usage on sequence vehicles_id_seq to authenticated;
-- The direct city test comes first: a row the import has just inserted is
-- not yet visible to admin_vehicle_ids() within the same statement.
create policy "admin reads vehicles in scope" on vehicles
  for select to authenticated
  using ((city_id = (select admin_city_id()) and (select admin_owns_city_registry()))
         or id in (select admin_vehicle_ids()));
create policy "city admin registers vehicles" on vehicles
  for insert to authenticated with check (city_id = (select admin_city_id()) and (select admin_owns_city_registry()));
create policy "city admin edits vehicles" on vehicles
  for update to authenticated
  using (city_id = (select admin_city_id()) and (select admin_owns_city_registry()))
  with check (city_id = (select admin_city_id()) and (select admin_owns_city_registry()));

grant select, insert, delete on vehicle_areas to authenticated;
create policy "admin reads vehicle areas in scope" on vehicle_areas
  for select to authenticated using (vehicle_id in (select admin_vehicle_ids()));
create policy "city admin sets vehicle areas" on vehicle_areas
  for insert to authenticated
  with check ((select admin_owns_city_registry()) and vehicle_id in (select admin_vehicle_ids())
              and jurisdiction_id in (select admin_ward_ids()));
create policy "city admin removes vehicle areas" on vehicle_areas
  for delete to authenticated
  using ((select admin_owns_city_registry()) and vehicle_id in (select admin_vehicle_ids()));

-- ---- assignments ----
grant select, insert (vehicle_id, worker_id, assigned_date, shift), update (worker_id), delete
  on vehicle_assignments to authenticated;
grant usage on sequence vehicle_assignments_id_seq to authenticated;
create policy "read assignments: own, office's workers, admin's vehicles" on vehicle_assignments
  for select to authenticated
  using (worker_id = my_worker_id()
         or worker_in_office(worker_id, my_admin_office_id())
         or vehicle_id in (select admin_vehicle_ids()));
create policy "admin assigns in scope" on vehicle_assignments
  for insert to authenticated
  with check (vehicle_id in (select admin_vehicle_ids()) and worker_id in (select admin_worker_ids()));
create policy "admin reassigns in scope" on vehicle_assignments
  for update to authenticated
  using (vehicle_id in (select admin_vehicle_ids()))
  with check (vehicle_id in (select admin_vehicle_ids()) and worker_id in (select admin_worker_ids()));
create policy "admin unassigns in scope" on vehicle_assignments
  for delete to authenticated
  using (vehicle_id in (select admin_vehicle_ids()));

-- Copy one day's assignments to another (rows already set on the target
-- day are kept). Runs as the caller: RLS decides what it may copy.
create or replace function copy_assignments(p_from date, p_to date)
returns int
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_rows int;
begin
  insert into vehicle_assignments (vehicle_id, worker_id, assigned_date, shift)
  select a.vehicle_id, a.worker_id, p_to, a.shift
  from vehicle_assignments a
  where a.assigned_date = p_from
    and a.vehicle_id in (select admin_vehicle_ids())
    and a.worker_id in (select admin_worker_ids())
  on conflict (vehicle_id, assigned_date, shift) do nothing;
  get diagnostics v_rows = row_count;
  return v_rows;
end $$;

-- ---- performance views (city admins) ----
revoke all on vehicle_performance, contractor_performance, vehicle_activity from anon, authenticated;

create view dashboard_vehicle_performance with (security_barrier) as
select vp.* from vehicle_performance vp
where vp.city_id = (select admin_city_id()) and (select admin_owns_city_registry());

create view dashboard_contractor_performance with (security_barrier) as
select cp.* from contractor_performance cp
where cp.city_id = (select admin_city_id()) and (select admin_owns_city_registry());

revoke all on dashboard_vehicle_performance, dashboard_contractor_performance from anon, authenticated;
grant select on dashboard_vehicle_performance, dashboard_contractor_performance to authenticated;

-- ════════════════════════════════════════════
-- 9. CSV IMPORT with a dry run
-- ════════════════════════════════════════════
create or replace function try_date(p text) returns date
language plpgsql immutable set search_path = public as $$
begin
  return nullif(btrim(p), '')::date;
exception when others then
  return null;
end $$;

-- p_rows: JSON array of objects with text values:
--   registration_number, vehicle_class, contractor, capacity_kg, fuel,
--   gps_device_id, commissioned_on (YYYY-MM-DD), wards ("12;14;15"), shift
-- Returns what would happen (dry run) or what happened, row by row:
--   create / update / reject, with reasons and warnings.
-- Runs as the caller: RLS decides what may be written.
create or replace function import_vehicles(p_rows jsonb, p_dry_run boolean default true)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_city int := admin_city_id();
  r record;
  v_reg text;
  v_class text;
  v_fuel text;
  v_shift text;
  v_cap int;
  v_date date;
  v_contractor_name text;
  v_contractor_id int;
  v_codes text[];
  v_ward_ids bigint[];
  v_code text;
  v_wid bigint;
  v_reasons text[];
  v_warnings text[];
  v_action text;
  v_vehicle_id int;
  v_seen text[] := '{}';
  v_out jsonb := '[]'::jsonb;
  v_counts jsonb := '{"create":0,"update":0,"reject":0}'::jsonb;
begin
  if v_city is null or not admin_owns_city_registry() then
    raise exception 'city_admin_only' using errcode = '42501';
  end if;
  if jsonb_typeof(p_rows) <> 'array' then
    raise exception 'rows must be an array' using errcode = '22023';
  end if;

  for r in select value as row, ordinality as n from jsonb_array_elements(p_rows) with ordinality loop
    v_reasons := '{}';
    v_warnings := '{}';
    v_contractor_id := null;
    v_ward_ids := '{}';

    v_reg := normalize_plate(r.row ->> 'registration_number');
    if v_reg is null then
      v_reasons := array_append(v_reasons, 'missing registration number');
    elsif v_reg = any (v_seen) then
      v_reasons := array_append(v_reasons, 'same plate appears earlier in this file');
    else
      v_seen := array_append(v_seen, v_reg);
      if not plate_format_ok(v_reg) then
        v_warnings := array_append(v_warnings, 'plate does not match the Indian format — check it');
      end if;
    end if;

    v_class := nullif(lower(regexp_replace(btrim(coalesce(r.row ->> 'vehicle_class', '')), '[\s-]+', '_', 'g')), '');
    if v_class is null then
      v_reasons := array_append(v_reasons, 'missing vehicle class');
    elsif v_class not in ('auto_tipper', 'compactor', 'tipper_truck', 'tractor_trailer', 'sweeping_machine', 'e_rickshaw', 'other') then
      v_reasons := array_append(v_reasons, format('unknown vehicle class "%s"', r.row ->> 'vehicle_class'));
    end if;

    v_cap := null;
    if nullif(btrim(coalesce(r.row ->> 'capacity_kg', '')), '') is not null then
      if btrim(r.row ->> 'capacity_kg') ~ '^[0-9]{1,7}$' and (r.row ->> 'capacity_kg')::int > 0 then
        v_cap := (r.row ->> 'capacity_kg')::int;
      else
        v_reasons := array_append(v_reasons, 'capacity_kg must be a whole number of kilograms');
      end if;
    end if;

    v_fuel := nullif(lower(btrim(coalesce(r.row ->> 'fuel', ''))), '');
    if v_fuel is not null and v_fuel not in ('diesel', 'cng', 'electric', 'other') then
      v_reasons := array_append(v_reasons, format('unknown fuel "%s"', r.row ->> 'fuel'));
    end if;

    v_date := null;
    if nullif(btrim(coalesce(r.row ->> 'commissioned_on', '')), '') is not null then
      v_date := try_date(r.row ->> 'commissioned_on');
      if v_date is null then
        v_reasons := array_append(v_reasons, 'commissioned_on must be a date (YYYY-MM-DD)');
      end if;
    end if;

    v_shift := coalesce(nullif(lower(btrim(coalesce(r.row ->> 'shift', ''))), ''), 'morning');
    if v_shift not in ('morning', 'afternoon', 'night') then
      v_reasons := array_append(v_reasons, format('unknown shift "%s"', r.row ->> 'shift'));
    end if;

    v_contractor_name := nullif(btrim(coalesce(r.row ->> 'contractor', '')), '');
    if v_contractor_name is not null then
      select id into v_contractor_id from contractors
      where city_id = v_city and lower(name) = lower(v_contractor_name);
      if v_contractor_id is null then
        v_warnings := array_append(v_warnings, format('contractor "%s" will be created', v_contractor_name));
      end if;
    end if;

    v_codes := array_remove(regexp_split_to_array(coalesce(r.row ->> 'wards', ''), '\s*[;|]\s*'), '');
    foreach v_code in array coalesce(v_codes, '{}') loop
      v_wid := null;
      select w.id into v_wid from jurisdictions w
      where w.city_id = v_city and w.level = 'ward' and w.code = btrim(v_code)
        and w.id in (select admin_ward_ids());
      if v_wid is null then
        v_reasons := array_append(v_reasons, format('unknown ward code "%s"', btrim(v_code)));
      else
        v_ward_ids := array_append(v_ward_ids, v_wid);
      end if;
    end loop;

    if cardinality(v_reasons) > 0 then
      v_action := 'reject';
    elsif exists (select 1 from vehicles where city_id = v_city and registration_number = v_reg) then
      v_action := 'update';
    else
      v_action := 'create';
    end if;

    if not p_dry_run and v_action <> 'reject' then
      if v_contractor_name is not null and v_contractor_id is null then
        insert into contractors (city_id, name) values (v_city, v_contractor_name)
        on conflict do nothing;
        select id into v_contractor_id from contractors where city_id = v_city and lower(name) = lower(v_contractor_name);
      end if;

      insert into vehicles (city_id, contractor_id, registration_number, vehicle_class, capacity_kg, fuel,
                            gps_device_id, commissioned_on)
      values (v_city, v_contractor_id, v_reg, v_class, v_cap, v_fuel,
              nullif(btrim(coalesce(r.row ->> 'gps_device_id', '')), ''), v_date)
      on conflict (city_id, registration_number) do update set
        contractor_id = coalesce(excluded.contractor_id, vehicles.contractor_id),
        vehicle_class = excluded.vehicle_class,
        capacity_kg = coalesce(excluded.capacity_kg, vehicles.capacity_kg),
        fuel = coalesce(excluded.fuel, vehicles.fuel),
        gps_device_id = coalesce(excluded.gps_device_id, vehicles.gps_device_id),
        commissioned_on = coalesce(excluded.commissioned_on, vehicles.commissioned_on)
      returning id into v_vehicle_id;

      -- Wards given: they replace that vehicle's areas for this shift.
      if cardinality(v_ward_ids) > 0 then
        delete from vehicle_areas where vehicle_id = v_vehicle_id and shift = v_shift;
        insert into vehicle_areas (vehicle_id, jurisdiction_id, shift)
        select v_vehicle_id, unnest(v_ward_ids), v_shift
        on conflict do nothing;
      end if;
    end if;

    v_counts := jsonb_set(v_counts, array[v_action], to_jsonb((v_counts ->> v_action)::int + 1));
    v_out := v_out || jsonb_build_object(
      'row', r.n, 'registration_number', coalesce(v_reg, r.row ->> 'registration_number'),
      'vehicle_class', v_class, 'action', v_action,
      'reasons', to_jsonb(v_reasons), 'warnings', to_jsonb(v_warnings));
  end loop;

  return jsonb_build_object('dry_run', p_dry_run, 'counts', v_counts, 'rows', v_out);
end $$;

-- Save a contractor and its areas in one go. Runs as the caller (RLS).
-- p_area_codes: ward codes, or zone codes for a whole zone. Returns the
-- contractor id and any codes that matched nothing.
create or replace function save_contractor(
  p_id int, p_name text, p_contract_ref text, p_contact_person text, p_phone text,
  p_contract_start date, p_contract_end date, p_is_active boolean, p_area_codes text[])
returns json
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_id int := p_id;
  v_city int := admin_city_id();
  v_code text;
  v_jid bigint;
  v_unknown text[] := '{}';
begin
  if v_id is null then
    insert into contractors (city_id, name, contract_ref, contact_person, phone, contract_start, contract_end, is_active)
    values (v_city, btrim(p_name), nullif(btrim(p_contract_ref), ''), nullif(btrim(p_contact_person), ''),
            nullif(btrim(p_phone), ''), p_contract_start, p_contract_end, coalesce(p_is_active, true))
    returning id into v_id;
  else
    update contractors set
      name = btrim(p_name), contract_ref = nullif(btrim(p_contract_ref), ''),
      contact_person = nullif(btrim(p_contact_person), ''), phone = nullif(btrim(p_phone), ''),
      contract_start = p_contract_start, contract_end = p_contract_end, is_active = coalesce(p_is_active, true)
    where id = v_id;
    if not found then
      raise exception 'contractor_not_found' using errcode = 'PT404';
    end if;
  end if;

  if p_area_codes is not null then
    delete from contractor_areas where contractor_id = v_id;
    foreach v_code in array p_area_codes loop
      continue when nullif(btrim(v_code), '') is null;
      select j.id into v_jid from jurisdictions j
      where j.city_id = v_city and j.code = btrim(v_code) and j.level in ('ward', 'zone')
      order by (j.level = 'ward') desc limit 1;
      if v_jid is null then
        v_unknown := array_append(v_unknown, btrim(v_code));
      else
        insert into contractor_areas (contractor_id, jurisdiction_id) values (v_id, v_jid) on conflict do nothing;
      end if;
      v_jid := null;
    end loop;
  end if;

  return json_build_object('id', v_id, 'unknown_codes', v_unknown);
end $$;

-- Contractor areas as ward / zone codes and names, for the drawer.
-- Wards are read through the tree; names and codes only, never geometry.
create or replace function contractor_area_list(p_contractor_id int)
returns table (jurisdiction_id bigint, level text, code text, name text, ward_codes text[])
language sql
stable
security definer
set search_path = public
as $$
  select j.id, j.level, j.code, j.name,
         array(select w.code from jurisdiction_tree t join jurisdictions w on w.id = t.descendant_id and w.level = 'ward'
               where t.ancestor_id = j.id order by w.code)
  from contractor_areas ca
  join contractors c on c.id = ca.contractor_id
  join jurisdictions j on j.id = ca.jurisdiction_id
  where ca.contractor_id = p_contractor_id
    and c.city_id = admin_city_id() and admin_owns_city_registry()
  order by j.level, j.code;
$$;

-- Registry settings for the UI.
create or replace function registry_settings()
returns json
language sql
stable
set search_path = public
as $$
  select json_build_object(
    'performance_period_days', performance_period_days(),
    'refresh_minutes', registry_refresh_minutes(),
    'missed_collection_daily_limit', missed_collection_daily_limit()
  );
$$;

-- ---- function access ----
revoke execute on function rebuild_jurisdiction_tree(), link_parents_spatially(int, text, text),
  derive_ulbs_from_authority(int), refresh_report_hierarchy(int), reports_set_hierarchy(),
  hierarchy_for_point(int, double precision, double precision),
  import_jurisdiction(text, text, text, text, text, int, text, double precision, text, text),
  refresh_registry_performance(), schedule_registry_refresh(), vehicles_normalize(), vehicle_assignments_stamp(),
  worker_ward_ids(uuid, date), push_digest_targets(), push_severe_targets(uuid)
  from public, anon, authenticated;
grant execute on function push_digest_targets(), push_severe_targets(uuid) to service_role;

revoke execute on function admin_vehicle_ids(), admin_worker_ids(), admin_owns_city_registry(),
  jurisdiction_in_admin_city(bigint), assignable_workers(), copy_assignments(date, date),
  import_vehicles(jsonb, boolean), save_contractor(int, text, text, text, text, date, date, boolean, text[]),
  contractor_area_list(int), registry_settings(), my_vehicle_today(), try_date(text)
  from public, anon;
grant execute on function admin_vehicle_ids(), admin_worker_ids(), admin_owns_city_registry(),
  jurisdiction_in_admin_city(bigint), assignable_workers(), copy_assignments(date, date),
  import_vehicles(jsonb, boolean), save_contractor(int, text, text, text, text, date, date, boolean, text[]),
  contractor_area_list(int), registry_settings(), my_vehicle_today(), try_date(text)
  to authenticated;
-- my_ward_ids is used inside worker policies: keep it callable.
grant execute on function my_ward_ids() to authenticated;

revoke execute on function report_missed_collection(double precision, double precision, date, text) from public;
grant execute on function report_missed_collection(double precision, double precision, date, text) to anon;

grant select, insert, update on contractors, vehicles to service_role;
grant select, insert, delete on contractor_areas, vehicle_areas to service_role;
grant select on vehicle_assignments, missed_collections, jurisdiction_tree to service_role;

-- First numbers now.
select refresh_registry_performance();

reset search_path;
