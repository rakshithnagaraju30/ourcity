-- Optional development fixtures. Run once on a new local database after importing Delhi wards.
begin;
select setseed(0.42);

with sample as materialized (select 28.6139 + (random() - 0.5) * 0.30 as lat, 77.2090 + (random() - 0.5) * 0.36 as lng from generate_series(1,300))
insert into reports (city_id, lat, lng, photo_url, description, status, moderation_status, created_at)
select c.id,
       r.lat, r.lng,
       'https://placehold.co/600x400.jpg?text=Delhi+sample',
       'Sample report',
       (array['open', 'open', 'in_progress', 'cleared'])[1 + floor(random() * 4)::int],
       'approved',
       now() - random() * interval '30 days'
from cities c, sample r
where c.slug = 'delhi' and city_location_status(c.id,r.lat,r.lng) = 'inside';

-- Not a real plate: the registry flags it as failing the plate format.
insert into vehicles (city_id, code, driver_name, jurisdiction_id, registration_number, vehicle_class)
select c.id, 'sample-van-dl1', 'Test driver', j.id, 'SAMPLE VAN DL1', 'other'
from cities c cross join lateral hierarchy_for_point(c.id,28.63150,77.21670) h
join jurisdictions j on j.id = h.ward_id where c.slug = 'delhi'
on conflict (code) do nothing;

insert into vehicle_areas (vehicle_id, jurisdiction_id)
select id, jurisdiction_id from vehicles where code = 'sample-van-dl1' on conflict do nothing;

-- Chronic spot 1: no bin nearby. Cleared 10 days ago and it usually comes
-- back every 9, so it is PREDICTED dirty and lands on today's route sheet
-- before anyone reports it.
insert into reports (city_id, lat, lng, photo_url, landmark, cause_guess, status, moderation_status, created_at)
select c.id, 28.63150, 77.21670, 'https://placehold.co/600x400.jpg?text=Chronic+spot+1',
       'Behind the sample bus stop (test data)', g.cause, 'cleared', 'approved', now() - g.ago
from cities c
cross join (values
  (interval '60 days', 'no_bin_nearby'), (interval '50 days', null), (interval '41 days', 'no_bin_nearby'),
  (interval '31 days', 'van_timing'), (interval '21 days', 'no_bin_nearby')
) as g (ago, cause)
where c.slug = 'delhi' and city_location_status(c.id,28.63150,77.21670) = 'inside';

update spots set
  state = 'cleared', times_reported = 5, times_cleared = 5, times_recurred = 4,
  avg_days_to_recur = 9, is_chronic = true,
  last_reported_at = now() - interval '21 days', last_cleared_at = now() - interval '10 days'
where extensions.st_dwithin(geog, extensions.st_setsrid(extensions.st_makepoint(77.21670, 28.63150), 4326)::extensions.geography, 5);

-- Chronic spot 2: construction debris, reported again and dirty now.
insert into reports (city_id, lat, lng, photo_url, landmark, cause_guess, status, moderation_status, created_at)
select c.id, 28.62100, 77.20500, 'https://placehold.co/600x400.jpg?text=Chronic+spot+2',
       'Next to the sample construction site (test data)', g.cause, g.status, 'approved', now() - g.ago
from cities c
cross join (values
  (interval '40 days', 'construction_debris', 'cleared'), (interval '25 days', 'construction_debris', 'cleared'),
  (interval '12 days', null, 'cleared'), (interval '1 day', 'construction_debris', 'open')
) as g (ago, cause, status)
where c.slug = 'delhi' and city_location_status(c.id,28.62100,77.20500) = 'inside';

update spots set
  state = 'active', times_reported = 4, times_cleared = 3, times_recurred = 3,
  avg_days_to_recur = 12.5, is_chronic = true,
  last_reported_at = now() - interval '1 day', last_cleared_at = now() - interval '6 days'
where extensions.st_dwithin(geog, extensions.st_setsrid(extensions.st_makepoint(77.20500, 28.62100), 4326)::extensions.geography, 5);


commit;
