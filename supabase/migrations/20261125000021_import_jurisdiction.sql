-- Used by scripts/import_boundaries.py: imports ONE feature and reports the
-- outcome instead of failing, so a single bad polygon never stops a run.
-- Returns 'inserted' | 'updated' | 'invalid: <reason>' | 'error: <message>'.
create or replace function import_jurisdiction(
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

  -- ~10 m at the default tolerance: plenty for "which ward is this point in".
  g := ST_SimplifyPreserveTopology(g, p_tolerance);
  if not ST_IsValid(g) then g := ST_MakeValid(g); end if; -- rare simplify artefacts
  g := ST_Multi(ST_CollectionExtract(g, 3));
  if g is null or ST_IsEmpty(g) then
    return 'invalid: empty after simplifying';
  end if;

  insert into jurisdictions (level, code, name, zone, authority, city_id, geom)
  values (p_level, p_code, p_name, p_zone, p_authority, p_city_id, g)
  on conflict (level, code) do update set
    name = excluded.name, zone = excluded.zone, authority = excluded.authority,
    city_id = excluded.city_id, geom = excluded.geom
  returning (xmax = 0) into v_inserted;

  return case when v_inserted then 'inserted' else 'updated' end;
exception when others then
  return 'error: ' || sqlerrm;
end $$;

revoke execute on function import_jurisdiction(text, text, text, text, text, int, text, double precision)
  from public, anon, authenticated;
