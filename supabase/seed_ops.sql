-- ============================================================
-- Worker / office TEST data (clearly fake). Run after the ward imports
-- (`npm run boundaries:delhi`, `boundaries:mumbai`, Mumbai zones), because
-- worker areas reference ward codes. Logins are created separately by
-- `node scripts/ops_accounts.mjs` (no auth users in SQL).
-- Safe to run again.
-- ============================================================
insert into offices (city_id, name, zone_jurisdiction_id, contact_phone)
select c.id, 'Delhi City Office (test)', null, '+910000000001'
from cities c where c.slug = 'delhi'
  and not exists (select 1 from offices where name = 'Delhi City Office (test)');

insert into offices (city_id, name, zone_jurisdiction_id, contact_phone)
select c.id, 'Mumbai K/East Ward Office (test)', z.id, '+910000000002'
from cities c join jurisdictions z on z.city_id = c.id and z.level = 'zone' and z.code = 'K/E'
where c.slug = 'mumbai'
  and not exists (select 1 from offices where name = 'Mumbai K/East Ward Office (test)');

insert into workers (office_id, name, phone)
select o.id, v.name, v.phone
from offices o
join (values
  ('Delhi City Office (test)', 'Test Worker A', '+919000000001', 'DL-TEST-01'),
  ('Delhi City Office (test)', 'Test Worker B', '+919000000002', 'DL-TEST-02'),
  ('Mumbai K/East Ward Office (test)', 'Test Worker M', '+919000000003', 'MH-TEST-01')
) as v (office, name, phone, vehicle) on v.office = o.name
on conflict (office_id, phone) do nothing;

-- Worker A and Worker B get DIFFERENT wards, so each must never see the other's.
insert into worker_areas (worker_id, jurisdiction_id)
select w.id, j.id
from workers w
join (values
  ('+919000000001', '172'), ('+919000000001', '141'), ('+919000000001', 'CANT_6'),
  ('+919000000002', '143'), ('+919000000002', '149'), ('+919000000002', '27')
) as a (phone, code) on a.phone = w.phone
join jurisdictions j on j.code = a.code and j.level = 'ward'
  and j.city_id = (select id from cities where slug = 'delhi')
on conflict do nothing;

-- Worker M: three wards inside the K/East zone.
insert into worker_areas (worker_id, jurisdiction_id)
select w.id, x.ward_id
from workers w
cross join lateral (
  select ward_id from office_ward_ids(w.office_id) ward_id order by ward_id limit 3
) x
where w.phone = '+919000000003'
on conflict do nothing;

-- ============================================================
-- Registry TEST data (clearly fake): contractors, vehicles, areas.
-- Assignments are left empty on purpose: workers fall back to worker_areas.
-- ============================================================
insert into contractors (city_id, name, contract_ref, contract_start, contract_end)
select c.id, v.name, v.ref, date '2026-04-01', date '2029-03-31'
from cities c
join (values
  ('delhi', 'Delhi Test Contractor (test)', 'TEST/DL/2026/01'),
  ('mumbai', 'Mumbai K/East Test Contractor (test)', 'TEST/MH/2026/01')
) as v (slug, name, ref) on v.slug = c.slug
on conflict do nothing;

-- Delhi contractor: workers A's and B's wards. Mumbai contractor: the whole K/E zone.
insert into contractor_areas (contractor_id, jurisdiction_id)
select k.id, j.id
from contractors k
join jurisdictions j on j.city_id = k.city_id and j.level = 'ward' and j.code in ('172', '141', 'CANT_6', '143', '149', '27')
where k.name = 'Delhi Test Contractor (test)'
on conflict do nothing;
insert into contractor_areas (contractor_id, jurisdiction_id)
select k.id, z.id
from contractors k
join jurisdictions z on z.city_id = k.city_id and z.level = 'zone' and z.code = 'K/E'
where k.name = 'Mumbai K/East Test Contractor (test)'
on conflict do nothing;

-- Plates go in messy on purpose: they are normalised on the way in.
-- "TEST GHOST 9" fails the plate format and has no activity: a ghost.
insert into vehicles (city_id, contractor_id, registration_number, vehicle_class, capacity_kg, fuel, gps_device_id, commissioned_on)
select k.city_id, k.id, v.plate, v.class, v.cap, v.fuel, v.gps, date '2026-04-01'
from contractors k
join (values
  ('Delhi Test Contractor (test)', 'DL 1G C-1234', 'compactor', 5000, 'cng', 'GPS-TEST-001'),
  ('Delhi Test Contractor (test)', 'dl-1g-c-5678', 'auto_tipper', 750, 'cng', null),
  ('Delhi Test Contractor (test)', 'TEST GHOST 9', 'tipper_truck', 8000, 'diesel', null),
  ('Mumbai K/East Test Contractor (test)', 'MH 02 AB 4321', 'compactor', 5000, 'diesel', null)
) as v (contractor, plate, class, cap, fuel, gps) on v.contractor = k.name
on conflict (city_id, registration_number) do nothing;

insert into vehicle_areas (vehicle_id, jurisdiction_id, shift)
select vh.id, j.id, 'morning'
from vehicles vh
join (values ('DL1GC1234', '172'), ('DL1GC1234', '141'), ('DL1GC1234', 'CANT_6'),
             ('DL1GC5678', '143'), ('DL1GC5678', '149'), ('DL1GC5678', '27')) as a (plate, code)
  on a.plate = vh.registration_number
join jurisdictions j on j.city_id = vh.city_id and j.level = 'ward' and j.code = a.code
on conflict do nothing;

-- Mumbai vehicle: the first ward of worker M.
insert into vehicle_areas (vehicle_id, jurisdiction_id, shift)
select vh.id, x.ward_id, 'morning'
from vehicles vh
cross join lateral (
  select wa.jurisdiction_id as ward_id from worker_areas wa
  join workers w on w.id = wa.worker_id and w.phone = '+919000000003'
  order by wa.jurisdiction_id limit 1
) x
where vh.registration_number = 'MH02AB4321'
on conflict do nothing;

select refresh_registry_performance();
