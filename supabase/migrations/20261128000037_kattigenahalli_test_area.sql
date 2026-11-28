-- Temporary reporting area around Kattigenahalli and REVA University.
-- This polygon is for testing and does not represent an official ward.
-- Keep public/boundaries/kattigenahalli*.json in sync with the envelope.
do $$
declare
  test_city_id int;
begin
  insert into public.cities (slug, name, center_lat, center_lng, default_zoom, is_active)
  values ('kattigenahalli', 'Kattigenahalli (Bengaluru test area)', 13.11777, 77.62612, 14, true)
  on conflict (slug) do update set is_active = true
  returning id into test_city_id;

  insert into public.jurisdictions (level, code, name, zone, authority, city_id, geom)
  values ('ward', 'KAT-TEST', 'Kattigenahalli test area', 'Yelahanka', 'Bengaluru', test_city_id,
          extensions.st_multi(extensions.st_makeenvelope(77.611, 13.104, 77.644, 13.133, 4326)))
  on conflict (city_id, level, code) do nothing;

  perform public.refresh_city_bounds(test_city_id);
  insert into public.jurisdiction_tree (ancestor_id, descendant_id, depth)
  select id, id, 0 from public.jurisdictions
  where city_id = test_city_id and level = 'ward' and code = 'KAT-TEST'
  on conflict do nothing;
end $$;
