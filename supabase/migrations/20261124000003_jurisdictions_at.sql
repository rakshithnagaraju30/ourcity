-- Returns every jurisdiction whose polygon contains the point.
-- NOTE: ST_Point takes (longitude, latitude). The rest of the project uses lat/lng.
-- The && bounding-box test comes first so the GiST index on geom is used.
create or replace function jurisdictions_at(p_lat double precision,
                                            p_lng double precision)
returns setof jurisdictions
language sql stable
set search_path = public, extensions
as $$
  select * from jurisdictions
  where geom && ST_SetSRID(ST_Point(p_lng, p_lat), 4326)
    and ST_Contains(geom, ST_SetSRID(ST_Point(p_lng, p_lat), 4326));
$$;
