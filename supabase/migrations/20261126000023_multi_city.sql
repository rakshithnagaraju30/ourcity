-- More than one city: ward codes are unique per city, and cities carry a
-- switch for whether the app offers them.

-- 1. Ward numbers repeat between cities (Delhi ward 80, Mumbai ward 80), so
--    codes are unique per (city, level), not globally. NULLS NOT DISTINCT
--    keeps rows without a city (the sample test ward) unique too.
alter table public.jurisdictions drop constraint jurisdictions_level_code_key;
alter table public.jurisdictions
  add constraint jurisdictions_city_level_code_key unique nulls not distinct (city_id, level, code);

create or replace function public.import_jurisdiction(
  p_level text, p_code text, p_name text, p_zone text, p_authority text,
  p_city_id int, p_geojson text, p_tolerance double precision)
returns text
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  g geometry;
  v_inserted boolean;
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

  insert into jurisdictions (level, code, name, zone, authority, city_id, geom)
  values (p_level, p_code, p_name, p_zone, p_authority, p_city_id, g)
  on conflict (city_id, level, code) do update set
    name = excluded.name, zone = excluded.zone, authority = excluded.authority, geom = excluded.geom
  returning (xmax = 0) into v_inserted;

  return case when v_inserted then 'inserted' else 'updated' end;
exception when others then
  return 'error: ' || sqlerrm;
end $$;

revoke execute on function public.import_jurisdiction(text, text, text, text, text, int, text, double precision)
  from public, anon, authenticated;

-- 2. Which cities the app offers in its city picker.
alter table public.cities add column is_active boolean not null default false;
update public.cities set is_active = true where slug in ('delhi', 'mumbai');

-- 3. Reports only for active cities with known ward boundaries, and only
--    inside that city's ward extent.
drop policy "anon can insert reports" on public.reports;
create policy "anon can insert reports"
on public.reports for insert
to anon
with check (
  photo_url like '%/storage/v1/object/public/report-photos/%'
  and (thumb_url is null or thumb_url like '%/storage/v1/object/public/report-photos/%')
  and category in ('garbage_pile', 'overflowing_bin', 'debris', 'dead_animal', 'burning_waste', 'other')
  and exists (
    select 1 from public.cities c
    where c.id = city_id
      and c.is_active
      and c.min_lat is not null
      and lat between c.min_lat - 0.02 and c.max_lat + 0.02
      and lng between c.min_lng - 0.02 and c.max_lng + 0.02
  )
);
