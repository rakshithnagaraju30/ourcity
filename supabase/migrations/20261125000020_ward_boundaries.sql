-- Ward boundaries: columns the importer fills, helpers it runs afterwards,
-- and the small counts RPC the map merges onto the static boundary file.
set search_path = public, extensions;

alter table jurisdictions
  add column zone text,
  add column city_id int references cities (id);
create index jurisdictions_city_level_idx on jurisdictions (city_id, level);

-- Each city's extent, recomputed from its ward polygons.
alter table cities
  add column min_lat double precision,
  add column min_lng double precision,
  add column max_lat double precision,
  add column max_lng double precision;

-- Recomputes one city's bounding box from its ward extents.
create or replace function refresh_city_bounds(p_city_id int)
returns void
language sql
security definer
set search_path = public, extensions
as $$
  update cities c set
    min_lng = ST_XMin(e.box), min_lat = ST_YMin(e.box),
    max_lng = ST_XMax(e.box), max_lat = ST_YMax(e.box)
  from (
    select ST_Extent(geom)::geometry as box
    from jurisdictions
    where city_id = p_city_id and level = 'ward' and geom is not null
  ) e
  where c.id = p_city_id and e.box is not null;
$$;

-- Reports made before the wards existed get linked now; spots without a
-- ward pick theirs up. Safe to run again. Returns the number of new links.
create or replace function relink_city_jurisdictions(p_city_id int)
returns int
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_links int;
begin
  insert into report_jurisdictions (report_id, jurisdiction_id)
  select r.id, j.id
  from reports r
  cross join lateral jurisdictions_at(r.lat, r.lng) j
  where r.city_id = p_city_id
  on conflict do nothing;
  get diagnostics v_links = row_count;

  update spots s set jurisdiction_id = (
    select j.id from jurisdictions_at(s.lat, s.lng) j where j.level = 'ward' limit 1
  )
  where s.city_id = p_city_id and s.jurisdiction_id is null;

  return v_links;
end $$;

-- Open and total approved reports per ward in a city. A few KB.
-- `code` is returned too: the browser merges by code, which stays the same
-- across databases (local and cloud ids can differ).
-- security definer: anon has no access to report_jurisdictions / jurisdictions.
create or replace function ward_report_counts(p_city_id int)
returns table (jurisdiction_id bigint, code text, open_count int, total_count int)
language sql
stable
security definer
set search_path = public
as $$
  select rj.jurisdiction_id,
         j.code,
         count(*) filter (where r.status <> 'cleared')::int,
         count(*)::int
  from report_jurisdictions rj
  join reports r on r.id = rj.report_id
  join jurisdictions j on j.id = rj.jurisdiction_id
  where r.moderation_status = 'approved'
    and r.city_id = p_city_id
    and j.level = 'ward'
  group by rj.jurisdiction_id, j.code;
$$;

revoke execute on function refresh_city_bounds(int) from public, anon, authenticated;
revoke execute on function relink_city_jurisdictions(int) from public, anon, authenticated;
grant execute on function ward_report_counts(int) to anon;

reset search_path;
